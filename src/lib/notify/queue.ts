/**
 * Drain policy for the queued email outbox.
 *
 * Publishing enqueues one row per student and the cron drains them. Two things
 * went wrong with the first version of the drain:
 *
 * 1. A row is moved to `sending` before the provider is called, but the select
 *    only ever looked for `pending`. If the run was killed — and 40 rows with a
 *    10-second timeout each is 400 seconds inside a 60-second function — every
 *    row it had touched stayed `sending` for good. The student was never mailed
 *    and nothing retried it. A claim now carries a timestamp so a stale one can
 *    be picked up again.
 * 2. The batch size ignored the time budget, so the function could be killed
 *    mid-batch. The drain now stops claiming new rows once the budget is spent
 *    and leaves them `pending` for the next run.
 */

/** Rows claimed per run. Small enough that a slow provider cannot eat the budget. */
export const DRAIN_BATCH = 25;

/** An attempt that has not finished by then is assumed dead. */
export const CLAIM_STALE_MS = 5 * 60 * 1000;

/** Stop claiming new rows after this long; the function is killed at 60s. */
export const DRAIN_BUDGET_MS = 45_000;

/** Attempts before a row is parked as `failed` instead of retried forever. */
export const MAX_ATTEMPTS = 3;

/** The instant before which an unfinished claim is treated as abandoned. */
export function staleClaimCutoff(now: number, staleMs: number = CLAIM_STALE_MS): string {
  return new Date(now - staleMs).toISOString();
}

/** True when a `sending` row was claimed too long ago to still be in flight. */
export function isStaleClaim(
  claimedAt: string | null,
  now: number,
  staleMs: number = CLAIM_STALE_MS
): boolean {
  // A row left `sending` by a version that had no claim timestamp cannot be in
  // flight: nothing is holding it.
  if (!claimedAt) return true;
  const at = new Date(claimedAt).getTime();
  if (!Number.isFinite(at)) return true;
  return now - at > staleMs;
}

/** True when the run has spent its time budget and must stop claiming rows. */
export function drainBudgetExhausted(
  startedAt: number,
  now: number,
  budgetMs: number = DRAIN_BUDGET_MS
): boolean {
  return now - startedAt >= budgetMs;
}

/**
 * What a failed send leaves behind: `pending` while attempts remain, `failed`
 * once the row has used them all. `attempts` counts the attempt that just
 * failed, so it is already incremented when this is called.
 */
export function nextQueueStatus(attempts: number, maxAttempts: number = MAX_ATTEMPTS): "pending" | "failed" {
  return attempts >= maxAttempts ? "failed" : "pending";
}
