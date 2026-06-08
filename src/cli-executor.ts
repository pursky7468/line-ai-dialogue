import { spawn } from 'child_process';
import * as path from 'path';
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

// For CLI tools that require a real TTY (WriteConsole API: claude, agy).
const STALL_CHECK_MS = 10_000;  // check every 10s
const STALL_WARN_MS  = 30_000;  // warn if no data for 30s
const DEBUG_LOG = path.join(WORK_DIR, 'logs', 'agy-debug.log');

function writeDebugLog(entry: string): void {
  try {
    const dir = path.join(WORK_DIR, 'logs');
    if (!require('fs').existsSync(dir)) require('fs').mkdirSync(dir, { recursive: true });
    require('fs').appendFileSync(DEBUG_LOG, entry, 'utf8');
  } catch { /* non-fatal */ }
}

// Runs until the process exits. The PID poller detects exit because ConPTY on
// Windows does not reliably send EOF to the master side. maxMs is an optional
// safety ceiling — use it when the child has its own built-in timeout so the
// server never blocks forever if that timeout is misconfigured or bypassed.
function runWithPty(cmd: string, args: string[], toolName: string, maxMs?: number): Promise<string> {
  return new Promise((resolve) => {
    const startAt = Date.now();
    const proc = pty.spawn(cmd, args, {
      name: 'xterm-color',
      cols: 220,
      rows: 50,
      cwd: WORK_DIR,
      env: process.env as Record<string, string>,
    });

    let output = '';
    let lastDataAt = Date.now();
    let settled = false;

    const settle = (result: string) => {
      if (settled) return;
      settled = true;
      clearInterval(pidPoller);
      clearInterval(stallChecker);
      if (hardTimer) clearTimeout(hardTimer);
      resolve(result);
    };

    proc.onData((data) => {
      output += data;
      lastDataAt = Date.now();
    });

    const pid = proc.pid;

    // Stall detector: warn to stdout + debug log if no new data for STALL_WARN_MS
    const stallChecker = setInterval(() => {
      if (settled) return;
      const silentMs = Date.now() - lastDataAt;
      if (silentMs >= STALL_WARN_MS) {
        const elapsedMs = Date.now() - startAt;
        const partial = stripAnsi(output).slice(-300);
        const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
        console.log(`[${ts}] WARN [${toolName}] stall detected — silent ${silentMs}ms, elapsed ${elapsedMs}ms, partial: ${JSON.stringify(partial)}`);
      }
    }, STALL_CHECK_MS);

    const pidPoller = setInterval(() => {
      try {
        process.kill(pid, 0); // throws ESRCH when process no longer exists
      } catch {
        proc.kill(); // force PTY cleanup so onExit fires
      }
    }, 1000);

    const hardTimer = maxMs
      ? setTimeout(() => {
          const elapsedMs = Date.now() - startAt;
          const silentMs = Date.now() - lastDataAt;
          const partial = stripAnsi(output);
          const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);

          // Write full diagnostic to debug log
          const entry = [
            `\n${'='.repeat(60)}`,
            `[${ts}] ${toolName} TIMEOUT DIAGNOSTIC`,
            `elapsed: ${elapsedMs}ms | silent: ${silentMs}ms | output bytes: ${output.length}`,
            `cmd: ${cmd} ${args.join(' ')}`,
            `--- partial output (last 1000 chars) ---`,
            partial.slice(-1000) || '(no output)',
            `${'='.repeat(60)}\n`,
          ].join('\n');

          writeDebugLog(entry);
          console.log(`[${ts}] ERROR [${toolName}] timeout after ${elapsedMs}ms, silent ${silentMs}ms — see logs/agy-debug.log`);

          proc.kill();
          const hint = partial.slice(-200).trim();
          settle(`[${toolName} 逾時 ${maxMs / 1000}s，卡住前的最後輸出]\n${hint || '（卡住前無任何輸出）'}`);
        }, maxMs)
      : undefined;

    proc.onExit(({ exitCode }) => {
      const clean = stripAnsi(output);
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

export interface ClaudeSessionResult {
  text: string;
  sessionId: string;
}

const activeClaudeProcs = new Map<string, pty.IPty>();

export function cancelClaudeSession(userId: string): boolean {
  const proc = activeClaudeProcs.get(userId);
  if (!proc) return false;
  try { proc.kill(); } catch {}
  activeClaudeProcs.delete(userId);
  return true;
}

const CLAUDE_TIMEOUT_MS = parseInt(process.env.CLAUDE_TIMEOUT_MS ?? '600000');

export function runClaudeSession(prompt: string, sessionId?: string, userId?: string): Promise<ClaudeSessionResult> {
  // cmd.exe /c treats \n as command separators; replace with space to keep meaning
  const safePrompt = prompt.replace(/\r?\n/g, ' ');
  const extra = ['--output-format', 'stream-json', '--verbose'];
  if (sessionId) extra.push('--resume', sessionId);
  const [cmd, args] = CLAUDE.wrap
    ? ['cmd.exe', ['/c', CLAUDE.cmd, '-p', safePrompt, ...extra]]
    : [CLAUDE.cmd, ['-p', safePrompt, ...extra]];

  return new Promise((resolve) => {
    const proc = pty.spawn(cmd, args, {
      name: 'xterm-color',
      cols: 32000,
      rows: 50,
      cwd: WORK_DIR,
      env: process.env as Record<string, string>,
    });

    if (userId) activeClaudeProcs.set(userId, proc);

    let lineBuffer = '';
    let settled = false;

    const settle = (result: ClaudeSessionResult) => {
      if (settled) return;
      settled = true;
      if (userId) activeClaudeProcs.delete(userId);
      clearInterval(pidPoller);
      clearTimeout(hardTimer);
      resolve(result);
    };

    proc.onData((data) => {
      lineBuffer += data;
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() ?? '';
      for (const raw of lines) {
        const raw2 = stripAnsi(raw);
        const startIdx = raw2.indexOf('{');
        const endIdx = raw2.lastIndexOf('}');
        if (startIdx === -1 || endIdx <= startIdx) continue;
        try {
          const ev = JSON.parse(raw2.substring(startIdx, endIdx + 1));
          if (ev.type === 'result') {
            settle({
              text: ev.is_error ? `[claude error]\n${ev.result ?? ''}` : (ev.result ?? '（無輸出）'),
              sessionId: ev.session_id ?? sessionId ?? '',
            });
          }
        } catch { /* partial or non-JSON line */ }
      }
    });

    const pid = proc.pid;
    const pidPoller = setInterval(() => {
      try { process.kill(pid, 0); }
      catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH') try { proc.kill(); } catch {}
      }
    }, 1000);

    const hardTimer = setTimeout(() => {
      try { proc.kill(); } catch {}
      settle({ text: `[claude 逾時 ${CLAUDE_TIMEOUT_MS / 1000}s]`, sessionId: sessionId ?? '' });
    }, CLAUDE_TIMEOUT_MS);

    proc.onExit(({ exitCode }) => {
      if (settled) return;
      const remaining = stripAnsi(lineBuffer);
      const remStart = remaining.indexOf('{');
      const remEnd = remaining.lastIndexOf('}');
      if (remStart !== -1 && remEnd > remStart) {
        try {
          const ev = JSON.parse(remaining.substring(remStart, remEnd + 1));
          if (ev.type === 'result') {
            settle({
              text: ev.is_error ? `[claude error]\n${ev.result ?? ''}` : (ev.result ?? '（無輸出）'),
              sessionId: ev.session_id ?? sessionId ?? '',
            });
            return;
          }
        } catch {}
      }
      const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
      writeDebugLog([
        `\n${'='.repeat(60)}`,
        `[${ts}] claude exit-without-result DIAGNOSTIC`,
        `exitCode: ${exitCode} | lineBuffer bytes: ${lineBuffer.length}`,
        `--- remaining buffer (last 500 chars) ---`,
        remaining.slice(-500) || '(empty)',
        `${'='.repeat(60)}\n`,
      ].join('\n'));
      settle({ text: `[claude 執行失敗 exit ${exitCode}]\n${remaining}`, sessionId: sessionId ?? '' });
    });
  });
}

const AGY_TIMEOUT_MS = 120_000;

export function runAgy(prompt: string): Promise<string> {
  const [cmd, args] = AGY.wrap
    ? ['cmd.exe', ['/c', AGY.cmd, '--print', prompt]]
    : [AGY.cmd, ['--print', prompt]];
  return runWithPty(cmd, args, 'agy', AGY_TIMEOUT_MS).then(filterAgyToolCalls);
}

export function runShell(command: string): Promise<string> {
  const psCmd = `$OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
  return runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], RUN_TIMEOUT, { tool: '指令', mergeStderr: true, shell: false });
}

export function runGit(args: string): Promise<string> {
  return runProcess(`git ${args}`, [], RUN_TIMEOUT, { tool: 'git', mergeStderr: true });
}

export function runRestart(): Promise<string> {
  const scriptPath = path.join(WORK_DIR, 'restart.ps1');
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', scriptPath, String(process.pid)], {
    detached: true,
    stdio: 'ignore',
  }).unref();
  return Promise.resolve('重啟中，約 15 秒後恢復服務...');
}
