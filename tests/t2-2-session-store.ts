import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-store-test-'));
process.env.WORK_DIR = tmpDir;

const {
  getClaudeSessionId,
  setClaudeSessionId,
  addRound,
  getRounds,
  getRecentAgents,
  setLastMessage,
  getLastMessage,
  clearSessionCache,
} = require('../src/session-store') as typeof import('../src/session-store');

let passed = 0;
let failed = 0;

function assert(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { console.log(`✅  ${label}`); passed++; }
  else {
    console.error(`❌  ${label}`);
    console.error(`    actual:   ${JSON.stringify(actual)}`);
    console.error(`    expected: ${JSON.stringify(expected)}`);
    failed++;
  }
}

function assertTruthy(label: string, value: unknown) {
  if (value) { console.log(`✅  ${label}`); passed++; }
  else { console.error(`❌  ${label} — got ${JSON.stringify(value)}`); failed++; }
}

// ── claudeSessionId ───────────────────────────────────────────────────────────

assert('getClaudeSessionId: new user returns undefined', getClaudeSessionId('u-new'), undefined);

setClaudeSessionId('u1', 'sess-abc');
assert('getClaudeSessionId: returns what was set', getClaudeSessionId('u1'), 'sess-abc');

setClaudeSessionId('u1', 'sess-xyz');
assert('setClaudeSessionId: overwrites previous', getClaudeSessionId('u1'), 'sess-xyz');

const sessionFile = path.join(tmpDir, 'cache', 'sessions', 'u1.session.json');
assertTruthy('setClaudeSessionId: persisted to disk', fs.existsSync(sessionFile));
const onDisk = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
assert('disk file has correct sessionId', onDisk.claudeSessionId, 'sess-xyz');

clearSessionCache();
assert('getClaudeSessionId: cleared from memory after clearSessionCache', getClaudeSessionId('u1'), undefined);
assert('session.json deleted from disk after clearSessionCache', fs.existsSync(sessionFile), false);

// ── addRound / getRounds / getRecentAgents ────────────────────────────────────

assert('getRounds: new user returns empty array', getRounds('u2'), []);
assert('getRecentAgents: new user returns empty array', getRecentAgents('u2'), []);

addRound('u2', 'msg1', 'claude', 'resp1');
addRound('u2', 'msg2', 'agy', 'resp2');
addRound('u2', 'msg3', 'claude', 'resp3');

assert('getRounds: returns all rounds', getRounds('u2').length, 3);
assert('getRecentAgents: returns agents in order', getRecentAgents('u2'), ['claude', 'agy', 'claude']);

// Ring buffer: MAX_ROUNDS = 5
for (let i = 4; i <= 7; i++) addRound('u2', `msg${i}`, 'agy', `resp${i}`);
assert('getRounds: ring buffer capped at 5', getRounds('u2').length, 5);
assert('getRounds: oldest round dropped', getRounds('u2')[0].userMessage, 'msg3');

// ── lastMessage ───────────────────────────────────────────────────────────────

assert('getLastMessage: new user returns undefined', getLastMessage('u3'), undefined);
setLastMessage('u3', 'hello');
assert('getLastMessage: returns what was set', getLastMessage('u3'), 'hello');
setLastMessage('u3', 'updated');
assert('setLastMessage: overwrites previous', getLastMessage('u3'), 'updated');

// ── user isolation ────────────────────────────────────────────────────────────

setClaudeSessionId('alice', 'alice-sess');
setClaudeSessionId('bob', 'bob-sess');
assert('alice sessionId unaffected by bob', getClaudeSessionId('alice'), 'alice-sess');
assert('bob sessionId independent', getClaudeSessionId('bob'), 'bob-sess');

addRound('alice', 'a1', 'claude', 'ar1');
addRound('bob', 'b1', 'agy', 'br1');
assert('alice rounds isolated from bob', getRecentAgents('alice'), ['claude']);
assert('bob rounds isolated from alice', getRecentAgents('bob'), ['agy']);

// ── rounds are ephemeral (not persisted to disk) ──────────────────────────────

addRound('u4', 'persist-msg', 'claude', 'persist-resp');
clearSessionCache();
assert('rounds reset after clearSessionCache (ephemeral)', getRounds('u4'), []);

// ── Cleanup ───────────────────────────────────────────────────────────────────

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
