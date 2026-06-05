import 'dotenv/config';
import express from 'express';
import { validateSignature, messagingApi } from '@line/bot-sdk';
import { checkAllowedUserIds, isAllowed } from './uid-guard';
import { route } from './command-router';

const PORT = parseInt(process.env.PORT ?? '3000');
const CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET!;
const CHANNEL_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN!;
const MAX_LENGTH = 4000;

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`[${ts}] ${level} ${msg}`);
}

checkAllowedUserIds();

const client = new messagingApi.MessagingApiClient({ channelAccessToken: CHANNEL_TOKEN });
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
  log('INFO', `CMD  << ${text}`);

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [{ type: 'text', text: '✅ 指令已受理，執行中...' }],
  });

  const start = Date.now();
  const result = await route(text);
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  const output =
    result.length > MAX_LENGTH
      ? result.slice(0, MAX_LENGTH) + '\n...[輸出過長，已截斷]'
      : result;

  log('INFO', `DONE >> ${elapsed}s | ${output.slice(0, 80).replace(/\n/g, '↵')}`);

  await client.pushMessage({
    to: userId,
    messages: [{ type: 'text', text: output }],
  });
}

app.listen(PORT, () => {
  log('INFO', `Server listening on port ${PORT}`);
});
