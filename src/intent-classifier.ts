export type Intent = 'claude' | 'agy' | 'git' | 'run';

const GIT_STRICT_RE = /^git\s/i;
const RUN_RE = /^(npm|node|ls|dir|mkdir|cd|cat|type|powershell|cmd|python|pip|yarn|pnpm|ts-node)\s/i;
// Meta-questions about the bot's own behavior → always Claude, not agy
const META_RE = /^(為什麼|為何|why\b)/i;
const AGY_RE =
  /review|批評|批判|盲點|找問題|找\s*bug|有沒有問題|有什麼問題|有什麼缺陷|有什麼風險|從.{0,10}角度|critique|feedback|給意見|獨立意見|幫我看|幫我評|幫我審|審查|評估|blind.?spot/i;

export function classify(message: string, recentAgents: ('claude' | 'agy')[]): Intent {
  const trimmed = message.trim();

  // Git: must start with "git "
  if (GIT_STRICT_RE.test(trimmed)) {
    return 'git';
  }

  // Shell runners
  if (RUN_RE.test(trimmed)) return 'run';

  // "為什麼/為何/why" questions are always explanatory — send to Claude, not agy
  if (META_RE.test(trimmed)) return 'claude';

  // Agy review intent
  if (AGY_RE.test(trimmed)) return 'agy';

  // Q5:B history bias — only if agy clearly dominates (>=2 of last 3 rounds)
  const recent = recentAgents.slice(-3);
  const agyCnt = recent.filter(a => a === 'agy').length;
  if (agyCnt >= 2) return 'agy';

  return 'claude';
}
