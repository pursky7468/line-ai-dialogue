import { runClaude, runAgy, runShell, runGit } from './cli-executor';

const HELP_TEXT = `可用指令：
/claude <prompt> — 執行 Claude CLI
/agy <prompt>    — 執行 Agy CLI
/run <指令>      — 執行 shell 指令
/git <指令>      — 執行 git 指令
/help            — 顯示此說明`;

export async function route(text: string): Promise<string> {
  const trimmed = text.trim();

  if (!trimmed.startsWith('/')) {
    return '未知指令，輸入 /help 查看可用指令';
  }

  const spaceIndex = trimmed.indexOf(' ');
  const cmd = (spaceIndex === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIndex)).toLowerCase();
  const args = spaceIndex === -1 ? '' : trimmed.slice(spaceIndex + 1).trim();

  switch (cmd) {
    case 'claude':
      if (!args) return '用法：/claude <prompt>';
      return runClaude(args);
    case 'agy':
      if (!args) return '用法：/agy <prompt>';
      return runAgy(args);
    case 'run':
      if (!args) return '用法：/run <shell 指令>';
      return runShell(args);
    case 'git':
      if (!args) return '用法：/git <git 指令>';
      return runGit(args);
    case 'help':
      return HELP_TEXT;
    default:
      return '未知指令，輸入 /help 查看可用指令';
  }
}
