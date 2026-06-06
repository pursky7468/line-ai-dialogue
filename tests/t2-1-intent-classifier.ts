import { classify, Intent } from '../src/intent-classifier';

interface Case {
  input: string;
  expected: Intent;
  agents?: ('claude' | 'agy')[];
}

const cases: Case[] = [
  // Layer 2 — git
  { input: 'git status', expected: 'git' },
  { input: 'git log --oneline -10', expected: 'git' },
  { input: 'git push origin main', expected: 'git' },

  // Layer 2 — run
  { input: 'npm run build', expected: 'run' },
  { input: 'node index.js', expected: 'run' },
  { input: 'ls -la', expected: 'run' },

  // Layer 2 — agy
  { input: '幫我 review 這段 code', expected: 'agy' },
  { input: '這個設計有什麼盲點', expected: 'agy' },
  { input: '有沒有問題', expected: 'agy' },
  { input: '從不同角度看看', expected: 'agy' },
  { input: 'give me critique of this', expected: 'agy' },

  // Default — claude
  { input: '幫我加一個登入功能', expected: 'claude' },
  { input: '解釋這段 code 在做什麼', expected: 'claude' },
  { input: '修改 README', expected: 'claude' },

  // Q5:B history bias — recent agy majority → bias to agy
  { input: '幫我改一下這段', expected: 'agy', agents: ['agy', 'agy', 'claude'] },
  // Q5:B history bias — tie or claude majority → claude
  { input: '幫我改一下這段', expected: 'claude', agents: ['claude', 'agy', 'claude'] },
];

let passed = 0;
let failed = 0;

for (const c of cases) {
  const got = classify(c.input, c.agents ?? []);
  if (got === c.expected) {
    console.log(`✅  "${c.input}" → ${got}`);
    passed++;
  } else {
    console.error(`❌  "${c.input}" → ${got} (expected ${c.expected})`);
    failed++;
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
