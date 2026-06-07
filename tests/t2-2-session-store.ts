import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// Point session-store at a temp dir so tests don't pollute cache/
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-store-test-'));
process.env.WORK_DIR = tmpDir;

// Use require() so the module is evaluated AFTER WORK_DIR is set.
const {
  setLastMessage,
  getLastMessage,
  getRecentAgents,
  addRound,
  checkOverflow,
  archiveRounds,
  getArchivePaths,
  getWorkingState,
  setWorkingState,
  isValidWorkingState,
  DEFAULT_WORKING_STATE,
  clearSessionCache,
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

addRound('u2', 'msg1', 'claude', 'resp1');
addRound('u2', 'msg2', 'agy', 'resp2');
addRound('u2', 'msg3', 'claude', 'resp3');

assert('getRecentAgents: default n=5, returns all 3 in order', getRecentAgents('u2'), ['claude', 'agy', 'claude']);
assert('getRecentAgents: n=2 returns last 2', getRecentAgents('u2', 2), ['agy', 'claude']);
assert('getRecentAgents: n=1 returns last 1', getRecentAgents('u2', 1), ['claude']);

// ── getWorkingState: no state yet ─────────────────────────────────────────

assert('getWorkingState: no state → null', getWorkingState('u3'), null);

// ── Multiple users stay isolated ──────────────────────────────────────────

setLastMessage('alice', 'alice-msg');
setLastMessage('bob', 'bob-msg');
assert('alice lastMessage unaffected by bob', getLastMessage('alice'), 'alice-msg');
assert('bob lastMessage independent', getLastMessage('bob'), 'bob-msg');

addRound('alice', 'a1', 'claude', 'alice-resp');
addRound('bob', 'b1', 'agy', 'bob-resp');
assert('alice rounds isolated from bob', getRecentAgents('alice'), ['claude']);
assert('bob rounds isolated from alice', getRecentAgents('bob'), ['agy']);

// ── rounds serialization and restoration ──────────────────────────────────

const uidPersist = 'u-persist-test';
addRound(uidPersist, 'persist-msg1', 'claude', 'persist-resp1');
addRound(uidPersist, 'persist-msg2', 'agy', 'persist-resp2');

const roundsFile = path.join(tmpDir, 'cache', 'sessions', `${uidPersist}.rounds.json`);
assertTruthy('rounds file exists on disk', fs.existsSync(roundsFile));

clearSessionCache();
assert('getRecentAgents: reloaded from disk', getRecentAgents(uidPersist), ['claude', 'agy']);

// ── T02-G (updated): overflow triggers JSONL archive, rounds cleared ───────

const uidOverflow = 'u-overflow-test';
for (let i = 0; i < 10; i++) {
  addRound(uidOverflow, `msg${i}`, i % 2 === 0 ? 'claude' : 'agy', `resp${i}`);
}
assertTruthy('T02-G: checkOverflow returns rounds when count=10', checkOverflow(uidOverflow));

archiveRounds(uidOverflow);

const archivePaths = getArchivePaths(uidOverflow);
assertTruthy('T02-G: archive directory has at least one .jsonl file', archivePaths.length > 0);

const jsonlContent = fs.readFileSync(archivePaths[0], 'utf8');
const jsonlLines = jsonlContent.trim().split('\n').filter(l => l.trim());
assert('T02-G: JSONL file has 10 lines (one per archived round)', jsonlLines.length, 10);

const firstLine = JSON.parse(jsonlLines[0]);
assertTruthy('T02-G: each JSONL line has userMessage', typeof firstLine.userMessage === 'string');
assertTruthy('T02-G: each JSONL line has agent', typeof firstLine.agent === 'string');
assertTruthy('T02-G: each JSONL line has agentResponse', typeof firstLine.agentResponse === 'string');
assertTruthy('T02-G: each JSONL line has timestamp', typeof firstLine.timestamp === 'number');

const roundsAfterArchive = JSON.parse(fs.readFileSync(
  path.join(tmpDir, 'cache', 'sessions', `${uidOverflow}.rounds.json`), 'utf8'
));
assert('T02-G: rounds.json is empty array after archiveRounds', roundsAfterArchive, []);
assert('T02-G: checkOverflow returns null after archive', checkOverflow(uidOverflow), null);

// Multiple overflows append to same monthly file
for (let i = 0; i < 10; i++) {
  addRound(uidOverflow, `msg2-${i}`, 'claude', `resp2-${i}`);
}
archiveRounds(uidOverflow);

const archivePaths2 = getArchivePaths(uidOverflow);
const jsonlLines2 = fs.readFileSync(archivePaths2[0], 'utf8').trim().split('\n').filter(l => l.trim());
assert('T02-G: second overflow appends to same monthly file (20 lines total)', jsonlLines2.length, 20);

// ── T03-A: working_state created and validated ────────────────────────────

const uidWs = 'u-working-state-test';
const initialState = { ...DEFAULT_WORKING_STATE, current_task: 'fix PTY timeout', key_terms: ['runWithPty'], status: 'working' as const };
setWorkingState(uidWs, initialState);

const ws = getWorkingState(uidWs);
assertTruthy('T03-A: getWorkingState returns non-null after setWorkingState', ws !== null);
assertTruthy('T03-A: current_task preserved', ws?.current_task === 'fix PTY timeout');
assertTruthy('T03-A: key_terms preserved', JSON.stringify(ws?.key_terms) === JSON.stringify(['runWithPty']));
assertTruthy('T03-A: status is working', ws?.status === 'working');
assertTruthy('T03-A: updated_at is set', (ws?.updated_at ?? 0) > 0);

const wsFile = path.join(tmpDir, 'cache', 'sessions', `${uidWs}.working_state.json`);
assertTruthy('T03-A: working_state.json exists on disk', fs.existsSync(wsFile));

const wsOnDisk = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
assertTruthy('T03-A: disk file has current_task', wsOnDisk.current_task === 'fix PTY timeout');

// ── T03-B: working_state restored from disk after restart ────────────────

clearSessionCache();

const wsRestored = getWorkingState(uidWs);
assertTruthy('T03-B: working_state loaded from disk after clearSessionCache', wsRestored !== null);
assertTruthy('T03-B: current_task correct after restore', wsRestored?.current_task === 'fix PTY timeout');
assertTruthy('T03-B: key_terms correct after restore', JSON.stringify(wsRestored?.key_terms) === JSON.stringify(['runWithPty']));

// ── T03-C: isValidWorkingState type guard ────────────────────────────────

assertTruthy('T03-C: valid state passes isValidWorkingState', isValidWorkingState(initialState));
assert('T03-C: null fails isValidWorkingState', isValidWorkingState(null), false);
assert('T03-C: missing status fails isValidWorkingState', isValidWorkingState({ current_task: '', key_terms: [], last_decision: '', next_step: '', context_refs: [] }), false);
assert('T03-C: wrong status value fails', isValidWorkingState({ ...initialState, status: 'unknown' }), false);
assert('T03-C: non-array key_terms fails', isValidWorkingState({ ...initialState, key_terms: 'not-array' }), false);

// ── Cleanup ───────────────────────────────────────────────────────────────

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
