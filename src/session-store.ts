import * as fs from 'fs';
import * as path from 'path';
import writeFileAtomic from 'write-file-atomic';

const WORK_DIR = process.env.WORK_DIR ?? process.cwd();
const SESSION_DIR = path.join(WORK_DIR, 'cache', 'sessions');
export const MAX_ROUNDS = 10;

export interface Round {
  userMessage: string;
  agentResponse: string;
  agent: 'claude' | 'agy';
  timestamp: number;
}

export interface WorkingState {
  current_task: string;
  key_terms: string[];
  last_decision: string;
  next_step: string;
  status: 'working' | 'waiting_for_user' | 'idle';
  context_refs: string[];
  updated_at: number;
}

export const DEFAULT_WORKING_STATE: WorkingState = {
  current_task: '',
  key_terms: [],
  last_decision: '',
  next_step: '',
  status: 'working',
  context_refs: [],
  updated_at: 0,
};

export function isValidWorkingState(obj: unknown): obj is WorkingState {
  if (!obj || typeof obj !== 'object') return false;
  const o = obj as Record<string, unknown>;
  return (
    typeof o.current_task === 'string' &&
    Array.isArray(o.key_terms) &&
    typeof o.last_decision === 'string' &&
    typeof o.next_step === 'string' &&
    (o.status === 'working' || o.status === 'waiting_for_user' || o.status === 'idle') &&
    Array.isArray(o.context_refs)
  );
}

interface Session {
  rounds: Round[];
  lastMessage: string;
  workingState: WorkingState | null;
}

const sessions = new Map<string, Session>();

function ensureSessionDir(): void {
  if (!fs.existsSync(SESSION_DIR)) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
  }
}

function roundsPath(userId: string): string {
  return path.join(SESSION_DIR, `${userId}.rounds.json`);
}

function workingStatePath(userId: string): string {
  return path.join(SESSION_DIR, `${userId}.working_state.json`);
}

function archiveDir(userId: string): string {
  return path.join(SESSION_DIR, `${userId}-archive`);
}

function archiveMonthlyPath(userId: string): string {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return path.join(archiveDir(userId), `${ym}.jsonl`);
}

function saveRounds(userId: string, rounds: Round[]): void {
  ensureSessionDir();
  fs.writeFileSync(roundsPath(userId), JSON.stringify(rounds, null, 2), 'utf8');
}

function getSession(userId: string): Session {
  if (!sessions.has(userId)) {
    const session: Session = { rounds: [], lastMessage: '', workingState: null };
    const rp = roundsPath(userId);
    if (fs.existsSync(rp)) {
      try { session.rounds = JSON.parse(fs.readFileSync(rp, 'utf8')); } catch {}
    }
    const wp = workingStatePath(userId);
    if (fs.existsSync(wp)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(wp, 'utf8'));
        if (isValidWorkingState(parsed)) session.workingState = parsed;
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

// Returns rounds copy if overflow threshold reached, null otherwise. Pure peek — no side effects.
export function checkOverflow(userId: string): Round[] | null {
  const session = getSession(userId);
  if (session.rounds.length >= MAX_ROUNDS) {
    return [...session.rounds];
  }
  return null;
}

export function archiveRounds(userId: string): void {
  const session = getSession(userId);
  if (session.rounds.length === 0) return;
  const dir = archiveDir(userId);
  fs.mkdirSync(dir, { recursive: true });
  const jsonlPath = archiveMonthlyPath(userId);
  const lines = session.rounds.map(r => JSON.stringify(r)).join('\n') + '\n';
  fs.appendFileSync(jsonlPath, lines, 'utf8');
  session.rounds = [];
  saveRounds(userId, []);
}

export function getArchivePaths(userId: string): string[] {
  const dir = archiveDir(userId);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.jsonl'))
    .map(f => path.join(dir, f))
    .sort();
}

export function addRound(userId: string, userMessage: string, agent: 'claude' | 'agy', agentResponse: string): void {
  const session = getSession(userId);
  session.rounds.push({ userMessage, agentResponse, agent, timestamp: Date.now() });
  saveRounds(userId, session.rounds);
}

export function getWorkingState(userId: string): WorkingState | null {
  return getSession(userId).workingState;
}

export function setWorkingState(userId: string, state: WorkingState): void {
  const updated = { ...state, updated_at: Date.now() };
  getSession(userId).workingState = updated;
  ensureSessionDir();
  writeFileAtomic.sync(workingStatePath(userId), JSON.stringify(updated, null, 2), 'utf8');
}

export function getRecentRoundsContext(userId: string, n: number = 5): string | null {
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

export function getAllWorkingStates(): Array<{ userId: string; state: WorkingState }> {
  if (!fs.existsSync(SESSION_DIR)) return [];
  const results: Array<{ userId: string; state: WorkingState }> = [];
  for (const file of fs.readdirSync(SESSION_DIR)) {
    if (!file.endsWith('.working_state.json')) continue;
    const userId = file.replace('.working_state.json', '');
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, file), 'utf8'));
      if (isValidWorkingState(parsed)) results.push({ userId, state: parsed });
    } catch {}
  }
  return results;
}

export function clearSessionCache(): void {
  sessions.clear();
}
