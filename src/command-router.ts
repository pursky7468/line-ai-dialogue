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

export interface RouteOptions {
  /** When true, await working-state update before returning (for test endpoints). */
  awaitWorkingState?: boolean;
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


function buildWorkingStateBlock(state: WorkingState): string {
  return `# 工作狀態\n\n${JSON.stringify(state, null, 2)}\n\n---\n\n`;
}

function buildArchiveHint(userId: string): string {
  const paths = getArchivePaths(userId);
  if (paths.length === 0) return '';
  return `\n\n> 完整對話歷史存於 ${paths[0].replace(/[^/\\]*$/, '')}，如需查閱歷史細節可自行讀取。\n\n`;
}


// Heuristic working-state extraction — deterministic, no external calls, no stall risk.
// LLM-based upgrade possible when a reliable lightweight API path is available.
function extractWorkingStateHeuristic(userId: string, round: Round): WorkingState {
  const current = getWorkingState(userId) ?? { ...DEFAULT_WORKING_STATE };

  // Technical terms: camelCase, PascalCase compound, snake_case, XxxError, --flags, .ts/.js/.json paths
  const techPattern = /[A-Z][a-z]+(?:[A-Z][a-z]+)+|[a-z]+(?:_[a-z]+)+|\b[A-Z]{2,}(?:[A-Z][a-z]+)+|\w+(?:Error|Exception|Timeout)\b|--[\w-]+|[\w./]+\.(?:ts|js|json|md)\b/g;
  const combined = round.userMessage + ' ' + round.agentResponse.slice(0, 1000);
  const extracted = [...new Set(combined.match(techPattern) ?? [])];
  const key_terms = [...new Set([...current.key_terms, ...extracted])].slice(0, 20);

  // Status from agent response keywords
  const lower = round.agentResponse.toLowerCase();
  const isDone = /完成|done|已解決|成功/.test(lower);
  const isWaiting = /請問|你想|你希望|需要你|需要您|請提供|哪種/.test(lower);
  const status: WorkingState['status'] = isDone ? 'idle' : isWaiting ? 'waiting_for_user' : 'working';

  const sentences = round.agentResponse.split(/[。！？\n]/).map(s => s.trim()).filter(s => s.length > 10);
  const last_decision = sentences[0]?.slice(0, 200) ?? current.last_decision;
  const next_step = sentences.at(-1)?.slice(0, 200) ?? current.next_step;

  return {
    current_task: round.userMessage.slice(0, 200),
    key_terms,
    last_decision,
    next_step,
    status,
    context_refs: current.context_refs,
    updated_at: Date.now(),
  };
}

// Per-userId write lock to prevent concurrent working_state writes
const wsLocks = new Map<string, Promise<void>>();

async function updateWorkingState(userId: string, lastRound: Round): Promise<void> {
  const prev = wsLocks.get(userId) ?? Promise.resolve();
  const next = prev.then(async () => {
    try {
      const updated = extractWorkingStateHeuristic(userId, lastRound);
      setWorkingState(userId, updated);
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

export async function route(text: string, userId: string, opts: RouteOptions = {}): Promise<RouteResult> {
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
        if (opts.awaitWorkingState) await updateWorkingState(userId, round);
        else void updateWorkingState(userId, round);
        return { text: response, agent: 'claude' };
      }

      case 'agy': {
        if (!args) return { text: '用法：/agy <prompt>' };
        setLastMessage(userId, args);
        const response = await callAgent(userId, 'agy', args);
        const round: Round = { userMessage: args, agent: 'agy', agentResponse: response, timestamp: Date.now() };
        addRound(userId, args, 'agy', response);
        if (opts.awaitWorkingState) await updateWorkingState(userId, round);
        else void updateWorkingState(userId, round);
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
        if (opts.awaitWorkingState) await updateWorkingState(userId, round);
        else void updateWorkingState(userId, round);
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
  if (opts.awaitWorkingState) await updateWorkingState(userId, round);
  else void updateWorkingState(userId, round);
  return { text: `[由 ${agent} 處理]\n${response}`, agent };
}
