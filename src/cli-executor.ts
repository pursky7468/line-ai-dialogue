import { spawn } from 'child_process';

const WORK_DIR = process.env.WORK_DIR ?? process.cwd();
const CLAUDE_TIMEOUT = parseInt(process.env.CLAUDE_TIMEOUT_MS ?? '120000');
const AGY_TIMEOUT = parseInt(process.env.AGY_TIMEOUT_MS ?? '120000');
const RUN_TIMEOUT = parseInt(process.env.RUN_TIMEOUT_MS ?? '30000');

interface RunOptions {
  tool: string;
  mergeStderr?: boolean;
  shell?: boolean;
}

function runProcess(cmd: string, args: string[], timeout: number, opts: RunOptions): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: WORK_DIR,
      shell: opts.shell ?? true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout!.setEncoding('utf8');
    child.stderr!.setEncoding('utf8');

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    child.stdout!.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr!.on('data', (chunk: string) => { stderr += chunk; });

    const timer = setTimeout(() => {
      timedOut = true;
      // child.kill() on Windows doesn't kill the full process tree;
      // use taskkill /F /T to force-kill all child processes
      if (child.pid) {
        spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { shell: false, stdio: 'ignore' });
      } else {
        child.kill();
      }
    }, timeout);

    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve(`[${opts.tool} 執行逾時（${timeout}ms）]`);
        return;
      }
      if (code === 0) {
        resolve(stdout || '（無輸出）');
      } else if (opts.mergeStderr) {
        resolve(`[指令失敗 exit ${code}]\n${(stdout + stderr).trim()}`);
      } else {
        resolve(`[${opts.tool} 執行失敗]\n${(stderr || stdout).trim()}`);
      }
    });
  });
}

export function runClaude(prompt: string): Promise<string> {
  return runProcess('claude', ['-p', prompt], CLAUDE_TIMEOUT, { tool: 'claude' });
}

export function runAgy(prompt: string): Promise<string> {
  return runProcess('agy', [prompt], AGY_TIMEOUT, { tool: 'agy' });
}

export function runShell(command: string): Promise<string> {
  // Use PowerShell directly (shell: false) for proper UTF-8 output on Windows
  const psCmd = `$OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
  return runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], RUN_TIMEOUT, { tool: '指令', mergeStderr: true, shell: false });
}

export function runGit(args: string): Promise<string> {
  // Pass as full string so shell handles any quoting in the args
  return runProcess(`git ${args}`, [], RUN_TIMEOUT, { tool: 'git', mergeStderr: true });
}
