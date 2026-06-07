import { runClaude, runAgy, runShell, runGit, runRestart } from './cli-executor';
import { classify } from './intent-classifier';
import {
  addRound,
  checkOverflow,
  clearRounds,
  buildSummaryPrompt,
  setSummaryContext,
  consumeSummaryContext,
  setLastMessage,
  getLastMessage,
  getRecentAgents,
  getRecentRoundsContext,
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
/restart         — 重啟伺服器與 tunnel
/help            — 顯示此說明

無前綴訊息將自動路由到適合的 agent（以 [由 X 處理] 標示）。
收到自動路由回覆後可使用 Quick Reply 按鈕切換 agent。`;

async function callAgent(userId: string, agent: 'claude' | 'agy', prompt: string): Promise<string> {
  const roundsToSummarize = checkOverflow(userId);
  if (roundsToSummarize) {
    try {
      const summary = await runClaude(buildSummaryPrompt(roundsToSummarize));
      if (summary.startsWith('[claude ')) {
        console.error('[session] summary generation returned error, rounds preserved:', summary.slice(0, 120));
      } else {
        setSummaryContext(userId, summary);
        clearRounds(userId);
      }
    } catch (err) {
      console.error('[session] summary generation failed, rounds preserved:', err instanceof Error ? err.message : String(err));
    }
  }
  const context = consumeSummaryContext(userId);
  const fullPrompt = context ? `# 對話歷史摘要\n\n${context}\n\n---\n\n${prompt}` : prompt;
  return agent === 'agy' ? runAgy(fullPrompt) : runClaude(fullPrompt);
}

export async function route(text: string, userId: string): Promise<RouteResult> {
  const trimmed = text.trim();

  // Layer 1: slash commands — no classification, direct dispatch
  if (trimmed.startsWith('/')) {
    const spaceIdx = trimmed.indexOf(' ');
    const cmd = (spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx)).toLowerCase();
    const args = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

    switch (cmd) {
      case 'claude': {
        if (!args) return { text: '用法：/claude <prompt>' };
        setLastMessage(userId, args);
        const response = await callAgent(userId, 'claude', args);
        addRound(userId, args, 'claude', response);
        return { text: response, agent: 'claude' };
      }

      case 'agy': {
        if (!args) return { text: '用法：/agy <prompt>' };
        setLastMessage(userId, args);
        const response = await callAgent(userId, 'agy', args);
        addRound(userId, args, 'agy', response);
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
        const recentCtx = getRecentRoundsContext(userId, 3);
        const promptWithCtx = recentCtx ? `${recentCtx}\n---\n\n${lastMsg}` : lastMsg;
        const result = await callAgent(userId, target, promptWithCtx);
        addRound(userId, lastMsg, target, result);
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

  // Layer 2: intent classification for natural language
  setLastMessage(userId, trimmed);
  const recentAgents = getRecentAgents(userId);
  const intent = classify(trimmed, recentAgents);

  if (intent === 'git') return { text: await runGit(trimmed) };
  if (intent === 'run') return { text: await runShell(trimmed) };

  const agent = intent; // 'claude' | 'agy'
  const response = await callAgent(userId, agent, trimmed);
  addRound(userId, trimmed, agent, response);
  return { text: `[由 ${agent} 處理]\n${response}`, agent };
}
