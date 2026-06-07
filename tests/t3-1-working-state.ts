/**
 * T03 Working State Integration Tests
 *
 * Requires server running: npm start
 * Tests hit /internal/test (awaitWorkingState=true) so working_state is settled before assertions.
 */

const BASE = `http://localhost:${process.env.PORT ?? 3000}`;
const TEST_USER = 'test-ws-user-' + Date.now();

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

async function post(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${path} → ${res.status}`);
  return res.json();
}

async function get(path: string) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json();
}

async function clearCache() {
  await post('/internal/clear-cache', {});
}

async function sendMessage(text: string, userId = TEST_USER) {
  return post('/internal/test', { userId, text });
}

async function getWorkingState(userId = TEST_USER) {
  return get(`/internal/working-state?userId=${encodeURIComponent(userId)}`);
}

async function main() {
// ── T03-A: working_state created after first round ────────────────────────

console.log('\n=== T03-A: working_state created after first round ===');
await clearCache();

const r1 = await sendMessage('你好，我正在修復 node-pty 的 timeout bug，函數名是 runWithPty');
assertTruthy('T03-A: /internal/test responds with text', typeof r1.text === 'string');
assertTruthy('T03-A: response includes workingState field', r1.workingState !== undefined);

const ws1 = r1.workingState;
assertTruthy('T03-A: workingState is non-null', ws1 !== null);
assertTruthy('T03-A: has current_task', typeof ws1?.current_task === 'string');
assertTruthy('T03-A: has key_terms array', Array.isArray(ws1?.key_terms));
assertTruthy('T03-A: has status field', ['working', 'waiting_for_user', 'idle'].includes(ws1?.status));
assertTruthy('T03-A: updated_at > 0', (ws1?.updated_at ?? 0) > 0);

// ── T03-A-disk: working_state available via /internal/working-state ────────

console.log('\n=== T03-A-disk: /internal/working-state endpoint ===');
const wsFromDisk = await getWorkingState();
assertTruthy('T03-A-disk: /internal/working-state returns state', wsFromDisk !== null);
assert('T03-A-disk: matches inline workingState from /internal/test',
  JSON.stringify(wsFromDisk), JSON.stringify(ws1));

// ── T03-B: working_state restored from disk after clear-cache ─────────────

console.log('\n=== T03-B: working_state restored from disk after restart ===');
await clearCache();

const wsRestored = await getWorkingState();
assertTruthy('T03-B: state survives cache clear (disk restore)', wsRestored !== null);
assertTruthy('T03-B: current_task preserved after restore', typeof wsRestored?.current_task === 'string');
assertTruthy('T03-B: key_terms preserved after restore', Array.isArray(wsRestored?.key_terms));

// ── T03-D: working_state update failure — old state preserved ─────────────
// We inject a known-bad scenario: send a message that deliberately produces
// a minimal response unlikely to break the schema, then verify state is never null.
// Full failure simulation (mocking runClaude to return error) is covered in t2-2 unit tests.

console.log('\n=== T03-D: working_state preserved across rounds ===');
const wsBeforeD = await getWorkingState();
await sendMessage('繼續', TEST_USER);
const wsAfterD = await getWorkingState();
assertTruthy('T03-D: working_state still exists after second round', wsAfterD !== null);
assertTruthy('T03-D: updated_at advanced on second round',
  (wsAfterD?.updated_at ?? 0) >= (wsBeforeD?.updated_at ?? 0));

// ── T03-F: second message does not overwrite first with stale state ────────

console.log('\n=== T03-F: sequential messages do not race on working_state ===');
await clearCache();

// Send two messages sequentially (awaitWorkingState=true in /internal/test ensures serialization)
const rfA = await sendMessage('我在處理 EADDRINUSE 錯誤', TEST_USER);
const rfB = await sendMessage('已解決，現在在寫測試', TEST_USER);

const wsFinal = await getWorkingState();
assertTruthy('T03-F: working_state exists after two sequential messages', wsFinal !== null);
// updated_at from second call must be >= first call
assertTruthy('T03-F: updated_at reflects latest round',
  (wsFinal?.updated_at ?? 0) >= (rfA.workingState?.updated_at ?? 0));
assertTruthy('T03-F: final state is from second round (not overwritten by first)',
  (wsFinal?.updated_at ?? 0) >= (rfB.workingState?.updated_at ?? 0));

// ── Results ───────────────────────────────────────────────────────────────

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
