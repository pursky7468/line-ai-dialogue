import { runClaude, runAgy, runShell, runGit, runRestart } from './cli-executor';
import { classify } from './intent-classifier';
import {
  addRound,
  checkOverflow,
  archiveRounds,
  setLastMessage,
  getLastMessage,
  getRecentAgents,
  getRecentRoundsContext,
  getWorkingState,
  setWorkingState,
  getArchivePaths,
  isValidWorkingState,
  DEFAULT_WORKING_STATE,
  WorkingState,
  Round,
} from './session-store';

export interface RouteResult {
  text: string;
  agent?: 'claude' | 'agy';
}

const CONTEXT_WINDOW_ROUNDS = parseInt(process.env.CONTEXT_WINDOW_ROUNDS ?? '5');

const HELP_TEXT = `可用指令：
/claude <prompt> — 強制由 Claude CLI 處理
/agy <prompt>    — 強制由 Agy CLI 處理
/run <指令>      — 執行 shell 指令
/git <指令>      — 執行 git 指令
/restart         — 重啟伺服器與 tunnel
/help            — 顯示此說明

無前綴訊息將自動路由到適合的 agent（以 [由 X 處理] 標示）。
收到自動路由回覆後可使用 Quick Reply 按鈕切換 agent。`;

const WORKING_STATE_UPDATE_PROMPT = `請根據以下對話，更新並回傳工作狀態 JSON。

欄位說明：
- current_task: 目前正在進行的任務（字串）
- key_terms: 重要技術術語、函數名、錯誤碼（字串陣列）
- last_decision: 最近做出的重要決策（字串）
- next_step: 預計的下一步行動（字串）
- status: "working"（進行中）| "waiting_for_user"（等待使用者）| "idle"（閒置）
- context_refs: 已讀取的 archive 檔案名稱（字串陣列）

當前狀態：
{CURRENT_STATE}

剛才的對話：
使用者：{USER_MESSAGE}
agent：{AGENT_RESPONSE}

請只回傳 JSON，不要加任何說明文字。`;

function buildWorkingStateBlock(state: WorkingState): string {
  return `# 工作狀態\n\n${JSON.stringify(state, null, 2)}\n\n---\n\n`;
}

function buildArchiveHint(userId: string): string {
  const paths = getArchivePaths(userId);
  if (paths.length === 0) return '';
  return `\n\n> 完整對話歷史存於 ${paths[0].replace(/[^/\\]*$/, '')}，如需查閱歷史細節可自行讀取。\n\n`;
}

function extractJson(response: string): unknown {
  const match = response.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

// Per-userId write lock to prevent concurrent working_state writes
const wsLocks = new Map<string, Promise<void>>();

async function updateWorkingState(userId: string, lastRound: Round): Promise<void> {
  const prev = wsLocks.get(userId) ?? Promise.resolve();
  const next = prev.then(async () => {
    try {
      const current = getWorkingState(userId) ?? { ...DEFAULT_WORKING_STATE };
      const prompt = WORKING_STATE_UPDATE_PROMPT
        .replace('{CURRENT_STATE}', JSON.stringify(current, null, 2))
        .replace('{USER_MESSAGE}', lastRound.userMessage)
        .replace('{AGENT_RESPONSE}', lastRound.agentResponse.slice(0, 800));
      const response = await runClaude(prompt);
      if (response.startsWith('[claude ')) {
        console.error('[working-state] update error, keeping previous state:', response.slice(0, 80));
        return;
      }
      const parsed = extractJson(response);
      if (!isValidWorkingState(parsed)) {
        console.error('[working-state] invalid schema, keeping previous state');
        return;
      }
      setWorkingState(userId, parsed);
    } catch (err) {
      console.error('[working-state] update failed:', err instanceof Error ? err.message : String(err));
    }
  });
  wsLocks.set(userId, next.catch(() => {}));
  return next;
}

async function callAgent(userId: string, agent: 'claude' | 'agy', prompt: string): Promise<string> {
  if (checkOverflow(userId)) {
    archiveRounds(userId);
  }

  const parts: string[] = [];
  const ws = getWorkingState(userId);
  if (ws) parts.push(buildWorkingStateBlock(ws));
  const recentCtx = getRecentRoundsContext(userId, CONTEXT_WINDOW_ROUNDS);
  if (recentCtx) parts.push(recentCtx + '\n');
  const archiveHint = buildArchiveHint(userId);
  if (archiveHint) parts.push(archiveHint);
  parts.push('---\n\n');
  parts.push(prompt);

  const fullPrompt = parts.join('');
  const response = agent === 'agy' ? await runAgy(fullPrompt) : await runClaude(fullPrompt);
  return response;
}

export async function route(text: string, userId: string): Promise<RouteResult> {
  const trimmed = text.trim();

  if (trimmed.startsWith('/')) {
    const spaceIdx = trimmed.indexOf(' ');
    const cmd = (spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx)).toLowerCase();
    const args = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

    switch (cmd) {
      case 'claude': {
        if (!args) return { text: '用法：/claude <prompt>' };
        setLastMessage(userId, args);
        const response = await callAgent(userId, 'claude', args);
        const round: Round = { userMessage: args, agent: 'claude', agentResponse: response, timestamp: Date.now() };
        addRound(userId, args, 'claude', response);
        void updateWorkingState(userId, round);
        return { text: response, agent: 'claude' };
      }

      case 'agy': {
        if (!args) return { text: '用法：/agy <prompt>' };
        setLastMessage(userId, args);
        const response = await callAgent(userId, 'agy', args);
        const round: Round = { userMessage: args, agent: 'agy', agentResponse: response, timestamp: Date.now() };
        addRound(userId, args, 'agy', response);
        void updateWorkingState(userId, round);
        return { text: response, agent: 'agy' };
      }

      case 'run':
        if (!args) return { text: '用法：/run <shell 指令>' };
        return { text: await runShell(args) };

      case 'git':
        if (!args) return { text: '用法：/git <git 指令>' };
        return { text: await runGit(args) };

      case 'switch': {
        const target = args.toLowerCase() as 'claude' | 'agy';
        if (target !== 'claude' && target !== 'agy') {
          return { text: '用法：/switch claude 或 /switch agy' };
        }
        const lastMsg = getLastMessage(userId);
        if (!lastMsg) return { text: '沒有可切換的上一則訊息' };
        const result = await callAgent(userId, target, lastMsg);
        const round: Round = { userMessage: lastMsg, agent: target, agentResponse: result, timestamp: Date.now() };
        addRound(userId, lastMsg, target, result);
        void updateWorkingState(userId, round);
        return { text: `[由 ${target} 處理]\n${result}`, agent: target };
      }

      case 'restart':
        return { text: await runRestart() };

      case 'help':
        return { text: HELP_TEXT };

      default:
        return { text: '未知指令，輸入 /help 查看可用指令' };
    }
  }

  setLastMessage(userId, trimmed);
  const recentAgents = getRecentAgents(userId);
  const intent = classify(trimmed, recentAgents);

  if (intent === 'git') return { text: await runGit(trimmed) };
  if (intent === 'run') return { text: await runShell(trimmed) };

  const agent = intent;
  const response = await callAgent(userId, agent, trimmed);
  const round: Round = { userMessage: trimmed, agent, agentResponse: response, timestamp: Date.now() };
  addRound(userId, trimmed, agent, response);
  void updateWorkingState(userId, round);
  return { text: `[由 ${agent} 處理]\n${response}`, agent };
}
