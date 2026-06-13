import 'dotenv/config';
import express from 'express';
import { validateSignature, messagingApi } from '@line/bot-sdk';
import { checkAllowedUserIds, isAllowed } from './uid-guard';
import { route, RouteResult } from './command-router';
import { clearSessionCache, getClaudeSessionId, getRounds } from './session-store';
import { cancelClaudeSession } from './cli-executor';
import path from 'path';
import fs from 'fs';
import http from 'http';

const PORT = parseInt(process.env.PORT ?? '3000');
const CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET!;
const CHANNEL_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN!;
const MAX_CHUNK = 4000;
const MAX_CHUNKS = 5;

function splitOutput(text: string): string[] {
  if (text.length <= MAX_CHUNK) return [text];
  const chunks: string[] = [];
  let pos = 0;
  while (pos < text.length && chunks.length < MAX_CHUNKS) {
    const end = pos + MAX_CHUNK;
    if (end >= text.length) {
      chunks.push(text.slice(pos));
      break;
    }
    const slice = text.slice(pos, end);
    const lastNL = slice.lastIndexOf('\n');
    const cutLen = lastNL > MAX_CHUNK / 2 ? lastNL : MAX_CHUNK;
    chunks.push(text.slice(pos, pos + cutLen));
    pos += cutLen;
    while (pos < text.length && text[pos] === '\n') pos++;
  }
  if (pos < text.length && chunks.length > 0) {
    chunks[chunks.length - 1] += '\n...[訊息過長，已截斷]';
  }
  return chunks;
}

function buildMessages(chunks: string[], result: RouteResult): messagingApi.Message[] {
  return chunks.map((c, i) => {
    const isLast = i === chunks.length - 1;
    const msg: messagingApi.TextMessage = { type: 'text', text: c };

    if (isLast && result.agent) {
      msg.quickReply = {
        items: [
          {
            type: 'action',
            action: { type: 'message', label: '🔄 改由 Claude', text: '/switch claude' },
          },
          {
            type: 'action',
            action: { type: 'message', label: '🔄 改由 Agy', text: '/switch agy' },
          },
        ],
      };
    }

    return msg;
  });
}

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`[${ts}] ${level} ${msg}`);
}

checkAllowedUserIds();

const client = new messagingApi.MessagingApiClient({ channelAccessToken: CHANNEL_TOKEN });

// Track users with an active long-running execution (Claude/agy)
const executingUsers = new Set<string>();
const app = express();

app.post('/webhook', express.raw({ type: '*/*' }), (req, res) => {
  const signature = req.headers['x-line-signature'];
  if (!signature || !validateSignature(req.body as Buffer, CHANNEL_SECRET, signature as string)) {
    log('WARN', 'Invalid signature — rejected');
    res.sendStatus(400);
    return;
  }

  res.sendStatus(200);

  const { events } = JSON.parse((req.body as Buffer).toString('utf8'));
  for (const event of events) {
    handleEvent(event).catch((err: Error) => log('ERROR', `handleEvent: ${err.message}`));
  }
});

interface LineTextMessageEvent {
  type: string;
  replyToken: string;
  source: { userId?: string };
  message: { type: string; text: string };
}

async function handleEvent(event: LineTextMessageEvent) {
  if (event.type !== 'message' || event.message.type !== 'text') return;

  const userId = event.source?.userId;
  if (!userId) return;
  if (!isAllowed(userId)) {
    log('WARN', `Blocked unauthorized user: ${userId}`);
    return;
  }

  const text = event.message.text;
  const trimmedText = text.trim();
  log('INFO', `CMD  << ${text}`);

  // /cancel bypasses the executing-user guard and kills the active process
  if (trimmedText.toLowerCase() === '/cancel') {
    const cancelled = cancelClaudeSession(userId);
    executingUsers.delete(userId);
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: cancelled ? '✅ 已取消執行中的任務。' : '目前沒有執行中的任務。' }],
    });
    return;
  }

  // Reject new messages while a task is running for this user
  if (executingUsers.has(userId)) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: '⏳ 上一個任務還在執行中，請稍候。\n發送 /cancel 可強制取消。' }],
    });
    return;
  }

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [{ type: 'text', text: '✅ 指令已受理，執行中...' }],
  });

  executingUsers.add(userId);
  const start = Date.now();
  try {
    const result = await route(text, userId);
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    const chunks = splitOutput(result.text);
    log('INFO', `DONE >> ${elapsed}s | agent=${result.agent ?? 'n/a'} | ${chunks[0].slice(0, 80).replace(/\n/g, '↵')}`);
    await client.pushMessage({ to: userId, messages: buildMessages(chunks, result) });
  } finally {
    executingUsers.delete(userId);
  }
}

app.post('/internal/test', express.json(), async (req, res) => {
  const ip = req.socket.remoteAddress ?? '';
  if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') {
    res.sendStatus(403);
    return;
  }
  const { userId, text } = req.body ?? {};
  if (!userId || !text) {
    res.status(400).json({ error: 'userId and text are required' });
    return;
  }
  try {
    const result = await route(text, userId);
    res.json({ ...result, claudeSessionId: getClaudeSessionId(userId) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
});

app.get('/internal/session-info', (req, res) => {
  const ip = req.socket.remoteAddress ?? '';
  if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') {
    res.sendStatus(403); return;
  }
  const { userId } = req.query;
  if (!userId || typeof userId !== 'string') {
    res.status(400).json({ error: 'userId query param required' }); return;
  }
  res.json({ claudeSessionId: getClaudeSessionId(userId), rounds: getRounds(userId) });
});

app.post('/internal/clear-cache', (req, res) => {
  const ip = req.socket.remoteAddress ?? '';
  if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') {
    res.sendStatus(403);
    return;
  }
  clearSessionCache();
  res.json({ ok: true });
});

// === 存檔雲端同步 API ===
const SAVE_DIR = path.join(__dirname, '../cache/game-saves');
if (!fs.existsSync(SAVE_DIR)) {
  fs.mkdirSync(SAVE_DIR, { recursive: true });
}

app.post('/api/save/upload', express.json(), (req, res) => {
  const { syncCode, saveData } = req.body ?? {};
  if (!syncCode || !saveData) {
    res.status(400).json({ error: '缺少 syncCode 或 saveData' });
    return;
  }

  const cleanCode = String(syncCode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanCode || cleanCode.length < 3) {
    res.status(400).json({ error: '無效的同步碼（最少 3 個字元，只允許英數字與底線）' });
    return;
  }

  const filePath = path.join(SAVE_DIR, `${cleanCode}.json`);
  try {
    fs.writeFileSync(filePath, JSON.stringify(saveData, null, 2), 'utf8');
    log('INFO', `Save uploaded for syncCode: ${cleanCode}`);
    res.json({ success: true, message: '存檔已成功上傳至雲端！', syncCode: cleanCode });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `上傳失敗: ${msg}` });
  }
});

app.get('/api/save/download', (req, res) => {
  const { syncCode } = req.query;
  if (!syncCode || typeof syncCode !== 'string') {
    res.status(400).json({ error: '需要 syncCode 參數' });
    return;
  }

  const cleanCode = syncCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const filePath = path.join(SAVE_DIR, `${cleanCode}.json`);

  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: `找不到同步碼 [${cleanCode}] 的雲端存檔` });
    return;
  }

  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const saveData = JSON.parse(content);
    log('INFO', `Save downloaded for syncCode: ${cleanCode}`);
    res.json({ success: true, saveData, syncCode: cleanCode });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `下載失敗: ${msg}` });
  }
});

// === Vite 開發伺服器代理與靜態資源 Fallback ===
app.use((req, res, next) => {
  // 排除特定的 Webhook/API 路由
  if (
    req.path.startsWith('/webhook') ||
    req.path.startsWith('/internal') ||
    req.path.startsWith('/api')
  ) {
    return next();
  }

  // 嘗試代理至本機啟動的 Vite dev server (預設埠號 5173)
  const proxyReq = http.request(
    {
      host: '127.0.0.1',
      port: 5173,
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 200, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', () => {
    // 若 Vite 未啟動，改為提供 sanguo-nobody-village-mvp/dist 的靜態建置檔案
    const distPath = path.join(__dirname, '../sanguo-nobody-village-mvp/dist');
    
    if (fs.existsSync(distPath)) {
      express.static(distPath)(req, res, () => {
        // SPA 路由 fallback 至 index.html
        res.sendFile(path.join(distPath, 'index.html'), (err) => {
          if (err) {
            res.status(502).send('無法讀取靜態 index.html');
          }
        });
      });
    } else {
      res.status(502).send(
        '<h3>無法載入《三國無名小村》網頁</h3>' +
        '<p>原因可能為以下之一：</p>' +
        '<ul>' +
        '<li>1. 您尚未在本機啟動 Vite 開發伺服器 (請至 <code>sanguo-nobody-village-mvp</code> 目錄下執行 <code>npm run dev</code>)</li>' +
        '<li>2. 且本機未偵測到靜態編譯目錄 <code>dist/</code> (請執行 <code>npm run build</code> 來產生靜態檔案)</li>' +
        '</ul>' +
        '<p>本伺服器 (Port 3000) 支援自動代理/Fallback 模式，啟動 Vite 或 Build 之後重整網頁即可。</p>'
      );
    }
  });

  if (req.readable) {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
});

const server = app.listen(PORT, () => {
  log('INFO', `Server listening on port ${PORT}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    log('ERROR', `Port ${PORT} already in use — run: Get-Process | Where-Object { $_.Name -eq 'node' } | Stop-Process`);
    process.exit(1);
  }
  throw err;
});

