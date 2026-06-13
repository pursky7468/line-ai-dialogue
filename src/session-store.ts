import * as fs from 'fs';
import * as path from 'path';
import writeFileAtomic from 'write-file-atomic';

const WORK_DIR = process.env.WORK_DIR ?? process.cwd();
const SESSIONS_DIR = path.join(WORK_DIR, 'cache', 'sessions');

export interface AgentRound {
  userMessage: string;
  agent: 'claude' | 'agy';
  agentResponse: string;
}

interface UserSession {
  claudeSessionId?: string;
  rounds: AgentRound[];    // ephemeral ring buffer — agy context only
  lastMessage?: string;
}

const MAX_ROUNDS = 5;
const sessions = new Map<string, UserSession>();

function sessionFile(userId: string): string {
  return path.join(SESSIONS_DIR, `${userId}.session.json`);
}

function loadFromDisk(userId: string): Pick<UserSession, 'claudeSessionId'> {
  try {
    const raw = fs.readFileSync(sessionFile(userId), 'utf8');
    const data = JSON.parse(raw);
    return { claudeSessionId: typeof data.claudeSessionId === 'string' ? data.claudeSessionId : undefined };
  } catch {
    return {};
  }
}

function saveToDisk(userId: string, claudeSessionId: string): void {
  try {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    writeFileAtomic.sync(sessionFile(userId), JSON.stringify({ claudeSessionId }), 'utf8');
  } catch { /* non-fatal */ }
}

function getSession(userId: string): UserSession {
  if (!sessions.has(userId)) {
    const { claudeSessionId } = loadFromDisk(userId);
    sessions.set(userId, { claudeSessionId, rounds: [] });
  }
  return sessions.get(userId)!;
}

export function getClaudeSessionId(userId: string): string | undefined {
  return getSession(userId).claudeSessionId;
}

export function setClaudeSessionId(userId: string, id: string): void {
  const s = getSession(userId);
  s.claudeSessionId = id;
  saveToDisk(userId, id);
}

export function addRound(
  userId: string,
  userMessage: string,
  agent: 'claude' | 'agy',
  agentResponse: string,
): void {
  const s = getSession(userId);
  s.rounds.push({ userMessage, agent, agentResponse });
  if (s.rounds.length > MAX_ROUNDS) s.rounds.shift();
}

export function getRounds(userId: string): AgentRound[] {
  return getSession(userId).rounds;
}

export function setLastMessage(userId: string, msg: string): void {
  getSession(userId).lastMessage = msg;
}

export function getLastMessage(userId: string): string | undefined {
  return getSession(userId).lastMessage;
}

export function getRecentAgents(userId: string): ('claude' | 'agy')[] {
  return getSession(userId).rounds.map(r => r.agent);
}

export function clearUserSession(userId: string): void {
  sessions.delete(userId);
  try {
    const f = sessionFile(userId);
    if (fs.existsSync(f)) fs.unlinkSync(f);
  } catch { /* non-fatal */ }
}

export function clearSessionCache(): void {
  sessions.clear();
  try {
    if (fs.existsSync(SESSIONS_DIR)) {
      for (const f of fs.readdirSync(SESSIONS_DIR)) {
        if (f.endsWith('.session.json')) fs.unlinkSync(path.join(SESSIONS_DIR, f));
      }
    }
  } catch { /* non-fatal */ }
}
