import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// Point session-store at a temp dir so tests don't pollute cache/
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-store-test-'));
process.env.WORK_DIR = tmpDir;

// Use require() so the module is evaluated AFTER WORK_DIR is set.
// Static import is hoisted before any user code runs, defeating the env assignment.
const {
  setLastMessage,
  getLastMessage,
  getRecentAgents,
  addRound,
  checkOverflow,
  consumeSummaryContext,
} = require('../src/session-store') as typeof import('../src/session-store');

let passed = 0;
let failed = 0;

function assert(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    console.log(`✅  ${label}`);
    passed++;
  } else {
    console.error(`❌  ${label}`);
    console.error(`    actual:   ${JSON.stringify(actual)}`);
    console.error(`    expected: ${JSON.stringify(expected)}`);
    failed++;
  }
}

function assertTruthy(label: string, value: unknown) {
  if (value) {
    console.log(`✅  ${label}`);
    passed++;
  } else {
    console.error(`❌  ${label} — expected truthy, got ${JSON.stringify(value)}`);
    failed++;
  }
}

// ── setLastMessage / getLastMessage ────────────────────────────────────────

assert('getLastMessage: unknown user returns empty string', getLastMessage('u-new'), '');
setLastMessage('u1', 'hello world');
assert('getLastMessage: returns what was set', getLastMessage('u1'), 'hello world');
setLastMessage('u1', 'updated');
assert('setLastMessage: overwrites previous value', getLastMessage('u1'), 'updated');

// ── getRecentAgents ────────────────────────────────────────────────────────

assert('getRecentAgents: no rounds → empty array', getRecentAgents('u2'), []);

addRound('u2', 'msg1', 'claude');
addRound('u2', 'msg2', 'agy');
addRound('u2', 'msg3', 'claude');

assert('getRecentAgents: default n=5, returns all 3 in order', getRecentAgents('u2'), ['claude', 'agy', 'claude']);
assert('getRecentAgents: n=2 returns last 2', getRecentAgents('u2', 2), ['agy', 'claude']);
assert('getRecentAgents: n=1 returns last 1', getRecentAgents('u2', 1), ['claude']);

// ── consumeSummaryContext — no summary yet ─────────────────────────────────

assert('consumeSummaryContext: no summary → null', consumeSummaryContext('u3'), null);

// ── addRound triggers summarize at MAX_ROUNDS (10) ────────────────────────

const uid = 'u-summary-test';

// Fill 10 rounds (triggers summarize + reset on the 11th addRound call)
for (let i = 0; i < 10; i++) {
  addRound(uid, `msg${i}`, i % 2 === 0 ? 'claude' : 'agy');
}

assert('before overflow: 10 rounds, no summary yet', consumeSummaryContext(uid), null);

// 11th round — triggers summarize
checkOverflow(uid);
addRound(uid, 'overflow-trigger', 'claude');

// consumeSummaryContext should now return the written summary
const summary = consumeSummaryContext(uid);
assertTruthy('summary generated after 11th round', summary);
assertTruthy('summary contains header', (summary as string).includes('對話歷史摘要'));
assertTruthy('summary references the user id', (summary as string).includes(uid));

// Consuming twice: second call returns null (flag cleared)
assert('consumeSummaryContext clears flag after first read', consumeSummaryContext(uid), null);

// Summary file persists on disk
const summaryFile = path.join(tmpDir, 'cache', 'sessions', `${uid}.summary.txt`);
assertTruthy('summary file exists on disk', fs.existsSync(summaryFile));

// ── Multiple users stay isolated ──────────────────────────────────────────

setLastMessage('alice', 'alice-msg');
setLastMessage('bob', 'bob-msg');
assert('alice lastMessage unaffected by bob', getLastMessage('alice'), 'alice-msg');
assert('bob lastMessage independent', getLastMessage('bob'), 'bob-msg');

addRound('alice', 'a1', 'claude');
addRound('bob', 'b1', 'agy');
assert('alice rounds isolated from bob', getRecentAgents('alice'), ['claude']);
assert('bob rounds isolated from alice', getRecentAgents('bob'), ['agy']);

// ── Cleanup ───────────────────────────────────────────────────────────────

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
