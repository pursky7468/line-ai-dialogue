import { spawn } from 'child_process';
import * as pty from 'node-pty';

// node-pty's kill() on Windows spawns conpty_console_list_agent via fork() to
// enumerate console processes. When we kill a PTY whose child has already exited
// (our PID-poll strategy), AttachConsole() inside the agent fails with an
// unhandled error that prints a stack trace to stderr. Patching fork() to use
// silent:true pipes the agent's stdio internally so the crash stays invisible.
// This must run before any pty.spawn() kill path is triggered.
(function patchForkForConptyAgent() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cp = require('child_process');
  const orig = cp.fork as typeof import('child_process').fork;
  cp.fork = (modulePath: string, args?: string[], opts?: object) => {
    const silent = typeof modulePath === 'string' && modulePath.includes('conpty_console_list_agent');
    return orig(modulePath, args, silent ? { ...opts, silent: true } : opts);
  };
}());

const WORK_DIR = process.env.WORK_DIR ?? process.cwd();
const CLAUDE_TIMEOUT = parseInt(process.env.CLAUDE_TIMEOUT_MS ?? '120000');
const AGY_TIMEOUT = parseInt(process.env.AGY_TIMEOUT_MS ?? '120000');
const RUN_TIMEOUT = parseInt(process.env.RUN_TIMEOUT_MS ?? '30000');

// Matches standard + private-mode VT100 sequences (e.g. \x1b[?25h, \x1b[?9001h)
const ANSI_RE = /\x1b\[[\x20-\x3F]*[\x40-\x7E]|\x1b\].*?\x07|\x1b[()][AB012]|\x1b[ABCDHIJMNORSTYZ\\^_]|\r/g;

function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, '').trim();
}

// agy outputs "I'll ..." / "I will ..." lines as tool-call announcements before
// the actual response. Strip everything up to and including the last such line
// so LINE only receives the final reply.
function filterAgyToolCalls(output: string): string {
  const lines = output.split('\n');
  let lastToolCallIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^I(?:'ll| will) /i.test(lines[i].trim())) lastToolCallIdx = i;
  }
  if (lastToolCallIdx === -1) return output;
  const core = lines.slice(lastToolCallIdx + 1).join('\n').trim();
  return core || output;
}

// For CLI tools that require a real TTY (WriteConsole API: claude, agy)
function runWithPty(cmd: string, args: string[], timeout: number, toolName: string): Promise<string> {
  return new Promise((resolve) => {
    const proc = pty.spawn(cmd, args, {
      name: 'xterm-color',
      cols: 220,
      rows: 50,
      cwd: WORK_DIR,
      env: process.env as Record<string, string>,
    });

    let output = '';
    let settled = false;
    // Tracks what triggered proc.kill(): 'pid-poll' = process exited naturally,
    // 'timeout' = hard timeout fired. null = onExit fired without any kill.
    let killedBy: 'pid-poll' | 'timeout' | null = null;

    const settle = (result: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearInterval(pidPoller);
      resolve(result);
    };

    proc.onData((data) => { output += data; });

    // ConPTY on Windows does not reliably send EOF when the child process exits,
    // so onExit never fires naturally. Poll the PID; when the child disappears,
    // force-kill the PTY master so onExit triggers and we return the output promptly.
    const pid = proc.pid;
    const pidPoller = setInterval(() => {
      try {
        process.kill(pid, 0); // throws ESRCH when process no longer exists
      } catch {
        killedBy = killedBy ?? 'pid-poll';
        proc.kill();
      }
    }, 1000);

    const hardTimer = setTimeout(() => {
      killedBy = killedBy ?? 'timeout';
      proc.kill();
    }, timeout);

    proc.onExit(({ exitCode }) => {
      const clean = stripAnsi(output);
      if (killedBy === 'timeout') {
        settle(`[${toolName} 執行逾時（${timeout}ms）]`);
        return;
      }
      settle(exitCode === 0 ? (clean || '（無輸出）') : `[${toolName} 執行失敗 exit ${exitCode}]\n${clean}`);
    });
  });
}

interface RunOptions {
  tool: string;
  mergeStderr?: boolean;
  shell?: boolean;
}

// For regular shell commands (run, git) — pipe-based, no PTY needed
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

function resolveCmd(name: string): { cmd: string; wrap: boolean } {
  const { execSync } = require('child_process');
  try {
    // Prefer .cmd path (Windows batch) over extensionless path
    const lines = execSync(`where ${name}`, { encoding: 'utf8' })
      .trim().split('\n').map((l: string) => l.trim());
    const cmdPath = lines.find((l: string) => l.toLowerCase().endsWith('.cmd'));
    const exePath = lines.find((l: string) => l.toLowerCase().endsWith('.exe'));
    if (cmdPath) return { cmd: cmdPath, wrap: true };   // .cmd → needs cmd.exe /c
    if (exePath) return { cmd: exePath, wrap: false };  // .exe → spawn directly
    return { cmd: lines[0], wrap: true };
  } catch {
    return { cmd: name, wrap: true };
  }
}

const CLAUDE = resolveCmd('claude');
const AGY = resolveCmd('agy');

export function runClaude(prompt: string): Promise<string> {
  const [cmd, args] = CLAUDE.wrap
    ? ['cmd.exe', ['/c', CLAUDE.cmd, '-p', prompt]]
    : [CLAUDE.cmd, ['-p', prompt]];
  return runWithPty(cmd, args, CLAUDE_TIMEOUT, 'claude');
}

export function runAgy(prompt: string): Promise<string> {
  const [cmd, args] = AGY.wrap
    ? ['cmd.exe', ['/c', AGY.cmd, '-p', prompt]]
    : [AGY.cmd, ['-p', prompt]];
  return runWithPty(cmd, args, AGY_TIMEOUT, 'agy').then(filterAgyToolCalls);
}

export function runShell(command: string): Promise<string> {
  const psCmd = `$OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
  return runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], RUN_TIMEOUT, { tool: '指令', mergeStderr: true, shell: false });
}

export function runGit(args: string): Promise<string> {
  return runProcess(`git ${args}`, [], RUN_TIMEOUT, { tool: 'git', mergeStderr: true });
}
