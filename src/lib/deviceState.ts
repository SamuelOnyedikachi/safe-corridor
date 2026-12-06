/** Shared caps and pure state helpers for the account switcher. */
export const MAX_DEVICE_ACCOUNTS = 10;

/** How many of `incoming` accounts can still join a device that already has `liveCount` live links. */
export function slotsLeft(liveCount: number, incoming: number, max = MAX_DEVICE_ACCOUNTS): number {
  return Math.max(0, Math.min(incoming, max - liveCount));
}

/**
 * After signing one account out of a device, which account should stay active?
 * Other live accounts are left untouched.
 */
export function nextActiveAfterSignOut(liveUserIds: string[], signedOutId: string, activeId: string | null): string | null {
  const left = liveUserIds.filter((id) => id !== signedOutId);
  if (activeId && activeId !== signedOutId && left.includes(activeId)) return activeId;
  return left[0] ?? null;
}

export type TwoFaQueue = { remaining: string[]; signed: number; attempted: number };

/** Advance the two-step queue after the current account's code is accepted. `remaining` is the accounts still waiting (not including the one just verified). */
export function afterTwoFaSuccess(q: TwoFaQueue):
  | { done: true; signed: number; attempted: number }
  | { done: false; current: string; remaining: string[]; signed: number; attempted: number } {
  const signed = q.signed + 1;
  if (!q.remaining.length) return { done: true, signed, attempted: q.attempted };
  return { done: false, current: q.remaining[0]!, remaining: q.remaining.slice(1), signed, attempted: q.attempted };
}

/** Neutral status used when more than one identifier was tried. Never names a failed account. */
export function signedInNotice(signed: number, attempted: number): string | null {
  if (attempted <= 1) return null;
  return `${signed} of ${attempted} signed in`;
}
