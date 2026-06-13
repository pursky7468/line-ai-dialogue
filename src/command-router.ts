import { runClaudeSession, runAgy, runShell, runGit, runRestart, cancelClaudeSession } from './cli-executor';
import { classify } from './intent-classifier';
import {
  addRound,
  getRounds,
  setLastMessage,
  getLastMessage,
  getRecentAgents,
  getClaudeSessionId,
  setClaudeSessionId,
  clearUserSession,
} from './session-store';

export interface RouteResult {
  text: string;
  agent?: 'claude' | 'agy';
}

const HELP_TEXT = `可用指令：
/claude <prompt> — 強制由 Claude CLI 處理
/agy <prompt>    — 強制由 Agy CLI 處理
/run <指令>      — 執行 shell 指令
/git <指令>      — 執行 git 指令
/cancel          — 取消目前執行中的 Claude 任務
/new             — 清除 Claude session，開始全新對話（無記憶）
/restart         — 重啟伺服器與 tunnel
/help            — 顯示此說明

無前綴訊息將自動路由到適合的 agent（以 [由 X 處理] 標示）。
收到自動路由回覆後可使用 Quick Reply 按鈕切換 agent。`;

function buildAgyPrompt(userId: string, prompt: string): string {
  const rounds = getRounds(userId);
  if (rounds.length === 0) return prompt;
  const history = rounds
    .map(r => `User: ${r.userMessage}\nAgent: ${r.agentResponse}`)
    .join('\n\n');
  return `${history}\n\nUser: ${prompt}`;
}

async function callClaude(userId: string, prompt: string): Promise<string> {
  const sessionId = getClaudeSessionId(userId);
  const result = await runClaudeSession(prompt, sessionId, userId);
  if (result.sessionId) setClaudeSessionId(userId, result.sessionId);
  addRound(userId, prompt, 'claude', result.text);
  return result.text;
}

async function callAgy(userId: string, prompt: string): Promise<string> {
  const fullPrompt = buildAgyPrompt(userId, prompt);
  const agyResponse = await runAgy(fullPrompt);
  addRound(userId, prompt, 'agy', agyResponse);

  // Pipe agy review into Claude for final synthesis
  const claudePrompt =
    `[Agy 獨立 review 結果]\n${agyResponse}\n\n` +
    `[使用者原始請求]\n${prompt}\n\n` +
    `請根據 agy 的 review 意見整合後回覆使用者，不需重複列出 agy 的原文。`;
  const sessionId = getClaudeSessionId(userId);
  const result = await runClaudeSession(claudePrompt, sessionId, userId);
  if (result.sessionId) setClaudeSessionId(userId, result.sessionId);
  addRound(userId, claudePrompt, 'claude', result.text);
  return result.text;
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
        const response = await callClaude(userId, args);
        return { text: response, agent: 'claude' };
      }

      case 'agy': {
        if (!args) return { text: '用法：/agy <prompt>' };
        setLastMessage(userId, args);
        const response = await callAgy(userId, args);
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
        const response = target === 'claude'
          ? await callClaude(userId, lastMsg)
          : await callAgy(userId, lastMsg);
        return { text: `[由 ${target} 處理]\n${response}`, agent: target };
      }

      case 'cancel': {
        const cancelled = cancelClaudeSession(userId);
        return { text: cancelled ? '✅ 已取消執行中的 Claude 任務。' : '目前沒有執行中的 Claude 任務。' };
      }

      case 'new': {
        clearUserSession(userId);
        return { text: '🆕 Session 已清除，下一則訊息將開始全新對話。' };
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
  const response = agent === 'claude'
    ? await callClaude(userId, trimmed)
    : await callAgy(userId, trimmed);
  const label = agent === 'agy' ? 'agy→claude' : 'claude';
  return { text: `[由 ${label} 處理]\n${response}`, agent };
}
