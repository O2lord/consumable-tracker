// Login rate limit: at most LOGIN_MAX_ATTEMPTS tries for one staff ID in a window, then wait for the window to end.
// Keyed by staff ID only: a ward shares one public address, and a forwarded address can be faked.
// Kept in memory, which is enough for the single app container; a restart clears it.

export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_MS = 15 * 60_000;
const MAX_KEYS = 5000;

type Attempts = { count: number; resetAt: number };
// Kept on globalThis so a hot reload in development does not empty it.
const store = globalThis as typeof globalThis & { __ctLoginAttempts?: Map<string, Attempts> };
const attempts = (store.__ctLoginAttempts ??= new Map<string, Attempts>());

/**
 * Counts one try and says whether it may go ahead. Counted before the password is checked, so a burst of parallel
 * requests cannot slip past the limit.
 */
export function takeLoginAttempt(key: string, now = Date.now()): boolean {
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    if (attempts.size >= MAX_KEYS) {
      const oldest = attempts.keys().next().value;
      if (oldest !== undefined) attempts.delete(oldest);
    }
    attempts.delete(key);
    attempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  if (current.count >= LOGIN_MAX_ATTEMPTS) return false;
  current.count += 1;
  return true;
}

/** After a successful sign-in or a password reset. */
export function clearLoginAttempts(key: string): void {
  attempts.delete(key);
}
