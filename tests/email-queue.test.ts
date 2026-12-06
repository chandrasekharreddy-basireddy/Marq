import test from "node:test";
import assert from "node:assert/strict";

import {
  CLAIM_STALE_MS,
  DRAIN_BUDGET_MS,
  MAX_ATTEMPTS,
  drainBudgetExhausted,
  isStaleClaim,
  nextQueueStatus,
  staleClaimCutoff,
} from "../src/lib/notify/queue";

/**
 * H-42: the email drain claimed a row by writing `sending`, but only ever
 * selected `pending`. A run killed at the function's 60-second limit (40 rows ×
 * a 10-second provider timeout is 400 seconds) left every row it had touched in
 * `sending` forever — never sent, never retried. The batch size also ignored the
 * budget, so the kill was routine rather than exceptional.
 */

const NOW = Date.UTC(2026, 11, 6, 0, 0, 0);

test("H-42 a claim older than the stale window is picked up again", () => {
  const justNow = new Date(NOW - 60_000).toISOString();
  const longAgo = new Date(NOW - CLAIM_STALE_MS - 1).toISOString();

  assert.equal(isStaleClaim(justNow, NOW), false);
  assert.equal(isStaleClaim(longAgo, NOW), true);
});

test("H-42 a row left in 'sending' with no claim timestamp is not in flight", () => {
  assert.equal(isStaleClaim(null, NOW), true);
  assert.equal(isStaleClaim("not a date", NOW), true);
});

test("H-42 the stale cutoff is the instant before which a claim is abandoned", () => {
  const cutoff = staleClaimCutoff(NOW);
  assert.equal(cutoff, new Date(NOW - CLAIM_STALE_MS).toISOString());
  assert.equal(new Date(cutoff).getTime() < NOW, true);
});

test("H-42 the drain stops claiming once its time budget is spent", () => {
  assert.equal(drainBudgetExhausted(NOW, NOW + 1_000), false);
  assert.equal(drainBudgetExhausted(NOW, NOW + DRAIN_BUDGET_MS - 1), false);
  assert.equal(drainBudgetExhausted(NOW, NOW + DRAIN_BUDGET_MS), true);
  // Even an absurdly late clock reading must not keep the loop running.
  assert.equal(drainBudgetExhausted(NOW, NOW + 10 * 60_000), true);
});

test("H-42 a failed send retries until the attempts are used, then parks", () => {
  assert.equal(nextQueueStatus(1), "pending");
  assert.equal(nextQueueStatus(2), "pending");
  assert.equal(nextQueueStatus(MAX_ATTEMPTS), "failed");
  assert.equal(nextQueueStatus(MAX_ATTEMPTS + 1), "failed");
});

test("H-42 the budget leaves room inside the function's 60-second limit", () => {
  // The longest single send waits 10s for the provider, so the last row claimed
  // inside the budget still finishes before the function is killed.
  assert.equal(DRAIN_BUDGET_MS + 10_000 <= 60_000, true);
});
