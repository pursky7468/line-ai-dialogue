/**
 * T1-1: node-pty baseline — cmd.exe /c echo hello
 *
 * 驗證 node-pty 在最簡單的 process（即時退出）上是否正確觸發 onExit。
 * 若連 echo 都無法在 3s 內觸發 onExit，問題在 node-pty / ConPTY 環境層。
 * 若 echo 正常、agy 不正常，問題在 agy 的退出方式與 ConPTY 的互動。
 */

import * as pty from 'node-pty';

const TIMEOUT_MS = 10_000;
const t0 = Date.now();
const ts = () => `+${String(Date.now() - t0).padStart(5)}ms`;

console.log('=== T1-1: node-pty baseline (echo) ===');
console.log(`${ts()} [SPAWN] cmd.exe /c echo hello`);
console.log('');

const proc = pty.spawn('cmd.exe', ['/c', 'echo', 'hello'], {
  name: 'xterm-color',
  cols: 220,
  rows: 50,
  cwd: process.cwd(),
  env: process.env as Record<string, string>,
});

let dataEvents = 0;

proc.onData((data) => {
  dataEvents++;
  const preview = data
    .replace(/\x1b\[[\x20-\x3F]*[\x40-\x7E]/g, '')
    .replace(/\r/g, '')
    .trim();
  console.log(`${ts()} [DATA ${String(dataEvents).padStart(2)}] len=${data.length} | "${preview}"`);
});

const killTimer = setTimeout(() => {
  console.log(`\n${ts()} [TIMEOUT] onExit never fired in ${TIMEOUT_MS}ms — killing`);
  proc.kill();
  setTimeout(() => {
    console.log(`${ts()} [RESULT] ❌ FAIL — onExit did not fire naturally`);
    process.exit(1);
  }, 2000);
}, TIMEOUT_MS);

proc.onExit(({ exitCode, signal }) => {
  clearTimeout(killTimer);
  const elapsed = Date.now() - t0;
  console.log(`\n${ts()} [EXIT ] exitCode=${exitCode} signal=${signal ?? 'none'}`);
  console.log(`         dataEvents=${dataEvents}  totalElapsed=${elapsed}ms`);
  console.log('');

  if (elapsed < 3000) {
    console.log(`✅ PASS — onExit fired in ${elapsed}ms (< 3s threshold)`);
    console.log('   node-pty exit detection is working correctly for simple processes.');
  } else {
    console.log(`❌ FAIL — onExit took ${elapsed}ms (threshold: 3s)`);
    console.log('   node-pty has exit-detection latency even for trivial processes.');
    console.log('   Possible cause: ConPTY buffering / winpty backend mismatch.');
  }
  process.exit(exitCode ?? 0);
});
