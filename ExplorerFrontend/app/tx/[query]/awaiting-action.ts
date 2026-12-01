import type { PendingStatus } from '@/app/lib/pendingTransaction';

/** How often the waiting view checks again. */
export const AWAIT_POLL_MS = 4000;
/** After this long without a sign of the transaction the view ends. */
export const AWAIT_GIVE_UP_MS = 120_000;
/** A page that keeps landing back on the waiting view is not reloaded more often than this. */
export const AWAIT_MAX_NAVIGATIONS = 3;

export type AwaitAction = 'wait' | 'open-pending' | 'open-confirmed' | 'give-up';

/**
 * Decides what the waiting view does after one check. A fresh transaction is
 * often unknown to the explorer for a few seconds, because its syncer reads the
 * node's pool on an interval. 'dropped' and 'unavailable' both mean "not seen
 * yet" here, so the view keeps waiting until the time is up.
 */
export function nextAwaitAction(status: PendingStatus, elapsedMs: number): AwaitAction {
  if (status === 'pending') return 'open-pending';
  if (status === 'mined') return 'open-confirmed';
  return elapsedMs >= AWAIT_GIVE_UP_MS ? 'give-up' : 'wait';
}

export type AwaitEnd = 'not-seen' | 'could-not-check';

/**
 * 'not-seen' needs at least one definite answer (pending, mined or dropped).
 * When every check failed, the explorer knows nothing about the transaction,
 * so the view says it could not check.
 */
export function awaitEnd(sawDefiniteAnswer: boolean): AwaitEnd {
  return sawDefiniteAnswer ? 'not-seen' : 'could-not-check';
}

export function isDefiniteAnswer(status: PendingStatus): boolean {
  return status !== 'unavailable';
}
