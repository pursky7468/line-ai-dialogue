import * as fs from 'fs';
import * as path from 'path';

const WORK_DIR = process.env.WORK_DIR ?? process.cwd();
const SESSION_DIR = path.join(WORK_DIR, 'cache', 'sessions');
const MAX_ROUNDS = 10;

interface Round {
  userMessage: string;
  agentResponse: string;
  agent: 'claude' | 'agy';
}

interface Session {
  rounds: Round[];
  lastMessage: string;
  summaryContext: string | null;
}

const sessions = new Map<string, Session>();

function ensureSessionDir(): void {
  if (!fs.existsSync(SESSION_DIR)) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
  }
}

function summaryPath(userId: string): string {
  return path.join(SESSION_DIR, `${userId}.summary.txt`);
}

function roundsPath(userId: string): string {
  return path.join(SESSION_DIR, `${userId}.rounds.json`);
}

function saveRounds(userId: string, rounds: Round[]): void {
  ensureSessionDir();
  fs.writeFileSync(roundsPath(userId), JSON.stringify(rounds, null, 2), 'utf8');
}

function getSession(userId: string): Session {
  if (!sessions.has(userId)) {
    const session: Session = { rounds: [], lastMessage: '', summaryContext: null };
    const p = summaryPath(userId);
    if (fs.existsSync(p)) {
      try { session.summaryContext = fs.readFileSync(p, 'utf8'); } catch {}
    }
    const rp = roundsPath(userId);
    if (fs.existsSync(rp)) {
      try {
        session.rounds = JSON.parse(fs.readFileSync(rp, 'utf8'));
      } catch {}
    }
    sessions.set(userId, session);
  }
  return sessions.get(userId)!;
}

export function setLastMessage(userId: string, message: string): void {
  getSession(userId).lastMessage = message;
}

export function getLastMessage(userId: string): string {
  return getSession(userId).lastMessage;
}

export function getRecentAgents(userId: string, n: number = 5): ('claude' | 'agy')[] {
  return getSession(userId).rounds.slice(-n).map(r => r.agent);
}

// Returns rounds to summarize if overflow, null otherwise. Does NOT clear rounds.
// Caller must call clearRounds() after summary is safely written to disk.
export function checkOverflow(userId: string): Round[] | null {
  const session = getSession(userId);
  if (session.rounds.length >= MAX_ROUNDS) {
    return [...session.rounds];
  }
  return null;
}

export function clearRounds(userId: string): void {
  const session = getSession(userId);
  session.rounds = [];
  saveRounds(userId, session.rounds);
}

export function addRound(userId: string, userMessage: string, agent: 'claude' | 'agy', agentResponse: string): void {
  const session = getSession(userId);
  session.rounds.push({ userMessage, agentResponse, agent });
  saveRounds(userId, session.rounds);
}

// Persists summary to disk and keeps it in memory for all future rounds.
export function setSummaryContext(userId: string, content: string): void {
  ensureSessionDir();
  fs.writeFileSync(summaryPath(userId), content, 'utf8');
  getSession(userId).summaryContext = content;
}

// Returns current summary (non-destructive — persists until next overflow).
export function consumeSummaryContext(userId: string): string | null {
  return getSession(userId).summaryContext;
}

export function buildSummaryPrompt(rounds: Round[]): string {
  const lines = [
    '以下是一段多輪對話的完整記錄。請將其壓縮成一段簡潔的摘要（300字以內），' +
    '保留重要決策、關鍵資訊和結論，作為後續對話的背景。只輸出摘要內容，不要加任何說明或標題。',
    '',
  ];
  for (const r of rounds) {
    lines.push(`使用者：${r.userMessage}`);
    lines.push(`${r.agent}：${r.agentResponse}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function getRecentRoundsContext(userId: string, n: number = 3): string | null {
  const rounds = getSession(userId).rounds.slice(-n);
  if (rounds.length === 0) return null;
  const lines = ['# 近期對話記錄\n'];
  for (const r of rounds) {
    lines.push(`使用者：${r.userMessage}`);
    lines.push(`${r.agent}：${r.agentResponse}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function clearSessionCache(): void {
  sessions.clear();
}
