export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

/** Pure helper: given the current failure count, returns the new state after a failed attempt. */
export function nextLockState(failedLoginCount: number, now: Date) {
  const count = failedLoginCount + 1;
  return {
    failedLoginCount: count >= MAX_FAILED_LOGINS ? 0 : count,
    lockedUntil: count >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCKOUT_MS) : null,
  };
}

export function isLocked(lockedUntil: Date | null | undefined, now: Date): boolean {
  return !!lockedUntil && lockedUntil.getTime() > now.getTime();
}
