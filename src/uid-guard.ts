import 'dotenv/config';

const ALLOWED_UIDS = new Set(
  (process.env.ALLOWED_USER_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

export function checkAllowedUserIds(): void {
  if (ALLOWED_UIDS.size === 0) {
    throw new Error('ALLOWED_USER_IDS is not set or empty — refusing to start');
  }
}

export function isAllowed(userId: string): boolean {
  return ALLOWED_UIDS.has(userId);
}
