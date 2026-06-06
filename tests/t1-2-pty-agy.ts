/**
 * T1-2: node-pty + agy — 完整時間軸診斷（含 PID polling fix 驗證）
 *
 * 用與 cli-executor.ts 完全相同的 spawn 設定執行 agy -p <prompt>，
 * 記錄 onData 時間軸與 onExit 觸發時機。
 *
 * 包含 PID polling fix：當 process.kill(pid, 0) 拋錯代表子 process 已死，
 * 立即呼叫 proc.kill() 強迫 PTY 清理，觸發 onExit。
 *
 * 預期結果：
 *   onExit 在 agy 完成後 ~1-2s 內觸發（透過 pid-poll），而非等待 TIMEOUT。
 */

import * as pty from 'node-pty';
import { execSync } from 'child_process';

// Same patch as cli-executor.ts — silence conpty_console_list_agent stderr
(function patchForkForConptyAgent() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cp = require('child_process');
  const orig = cp.fork as typeof import('child_process').fork;
  cp.fork = (modulePath: string, args?: string[], opts?: object) => {
    const silent = typeof modulePath === 'string' && modulePath.includes('conpty_console_list_agent');
    return orig(modulePath, args, silent ? { ...opts, silent: true } : opts);
  };
}());

const PROMPT = process.argv[2] ?? "Say 'hello' and exit. Do not run any tools.";
const TIMEOUT_MS = 60_000;

const t0 = Date.now();
const ts = () => `+${String(Date.now() - t0).padStart(5)}ms`;

function resolveCmd(name: string): { cmd: string; wrap: boolean } {
  try {
    const lines = execSync(`where ${name}`, { encoding: 'utf8' })
      .trim().split('\n').map((l) => l.trim());
    const cmdPath = lines.find((l) => l.toLowerCase().endsWith('.cmd'));
    const exePath = lines.find((l) => l.toLowerCase().endsWith('.exe'));
    if (cmdPath) return { cmd: cmdPath, wrap: true };
    if (exePath) return { cmd: exePath, wrap: false };
    return { cmd: lines[0], wrap: true };
  } catch {
    return { cmd: name, wrap: true };
  }
}

const agy = resolveCmd('agy');
const [spawnCmd, spawnArgs] = agy.wrap
  ? ['cmd.exe', ['/c', agy.cmd, '-p', PROMPT]]
  : [agy.cmd, ['-p', PROMPT]];

console.log('=== T1-2: node-pty + agy (with PID-poll fix) ===');
console.log(`${ts()} [INFO ] resolved: ${agy.cmd} (wrap=${agy.wrap})`);
console.log(`${ts()} [INFO ] prompt: "${PROMPT}"`);
console.log(`${ts()} [SPAWN] ${spawnCmd} ${spawnArgs.join(' ')}`);
console.log('');

const proc = pty.spawn(spawnCmd, spawnArgs, {
  name: 'xterm-color',
  cols: 220,
  rows: 50,
  cwd: process.cwd(),
  env: process.env as Record<string, string>,
});

let dataEvents = 0;
let totalBytes = 0;
let settled = false;
let killedBy: 'pid-poll' | 'timeout' | null = null;

const ANSI_RE = /\x1b\[[\x20-\x3F]*[\x40-\x7E]|\x1b\].*?\x07|\x1b[()][AB012]|\x1b[ABCDHIJMNORSTYZ\\^_]/g;
const stripAnsi = (s: string) => s.replace(ANSI_RE, '').replace(/\r/g, '');

proc.onData((data) => {
  dataEvents++;
  totalBytes += data.length;
  const clean = stripAnsi(data).trim();
  const preview = clean.length > 80 ? clean.slice(0, 77) + '...' : clean;
  console.log(`${ts()} [DATA ${String(dataEvents).padStart(2)}] raw=${data.length}B | "${preview}"`);
});

const pid = proc.pid;
console.log(`${ts()} [INFO ] pid=${pid}`);

const pidPoller = setInterval(() => {
  try {
    process.kill(pid, 0);
  } catch {
    console.log(`${ts()} [PID  ] process.kill(${pid}, 0) threw — child has exited`);
    killedBy = killedBy ?? 'pid-poll';
    proc.kill();
  }
}, 1000);

const hardTimer = setTimeout(() => {
  console.log(`\n${ts()} [HARD ] ${TIMEOUT_MS}ms hard timeout — killing`);
  killedBy = killedBy ?? 'timeout';
  proc.kill();
  setTimeout(() => {
    if (!settled) {
      console.log(`${ts()} [FATAL] onExit never fired after kill — Diagnosis C`);
      process.exit(1);
    }
  }, 3000);
}, TIMEOUT_MS);

proc.onExit(({ exitCode, signal }) => {
  if (settled) return;
  settled = true;
  clearTimeout(hardTimer);
  clearInterval(pidPoller);

  const elapsed = Date.now() - t0;
  console.log(`\n${ts()} [EXIT ] exitCode=${exitCode} signal=${signal ?? 'none'} killedBy=${killedBy ?? 'natural'}`);
  console.log(`         dataEvents=${dataEvents}  totalBytes=${totalBytes}  elapsed=${elapsed}ms`);
  console.log('');

  if (killedBy === 'timeout') {
    console.log('❌ FAIL — hard timeout fired before pid-poll detected exit');
    console.log('   PID polling did not help. Investigate whether proc.pid is the correct PID.');
    process.exit(1);
  }

  const detectedBy = killedBy === 'pid-poll' ? 'PID poll' : 'natural onExit';
  console.log(`✅ onExit fired via [${detectedBy}] at ${elapsed}ms`);

  if (killedBy === 'pid-poll') {
    console.log('   Bug A fix confirmed: PID polling detected exit and forced PTY cleanup.');
  } else {
    console.log('   Bonus: onExit fired naturally (ConPTY behaved correctly this run).');
  }

  if (totalBytes === 0) {
    console.log('');
    console.log('⚠️  Output: 0 bytes captured — Bug B still present.');
    console.log('   Write T1-3 to investigate raw PTY output (hex dump).');
  } else {
    console.log('');
    console.log(`   Captured ${totalBytes}B total via PTY.`);
  }

  process.exit(killedBy === 'timeout' ? 1 : 0);
});
