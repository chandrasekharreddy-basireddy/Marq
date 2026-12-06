/**
 * Recheck resolution rules.
 *
 * A recheck ticket moves `open` → `under_review` → one of the three resolved
 * states. Two things went wrong when the route decided this inline:
 *
 * 1. It never looked at the ticket's current status, so a ticket that was
 *    already resolved could be resolved again. The second pass recorded
 *    `previous_score` as the score the first pass had written — the timeline
 *    then claims the mark was 8 and "corrected" to 9 when it started at 6 — and
 *    it re-sent the student the same email.
 * 2. A `resolved_updated` without a score was only caught by an early check that
 *    ran before the assessment's `max_marks` was known, so the range check had
 *    to be repeated in the route body.
 *
 * The whole decision lives here now, and the route only writes once it is told
 * what to write.
 */

export type RecheckStatus =
  | "open"
  | "under_review"
  | "resolved_updated"
  | "resolved_unchanged"
  | "rejected";

/** The statuses a faculty member or admin may move a ticket into. */
export type ResolutionRequest = "under_review" | "resolved_updated" | "resolved_unchanged" | "rejected";

const CLOSED_STATUSES: ReadonlyArray<string> = ["resolved_updated", "resolved_unchanged", "rejected"];

/** True once a ticket has reached any of the three resolved states. */
export function isRecheckClosed(status: string): boolean {
  return CLOSED_STATUSES.includes(status);
}

export type ResolutionPlan =
  | {
      ok: true;
      /** True only for `resolved_updated`: the mark itself must be rewritten. */
      appliesScore: boolean;
      /** What the ticket's `updated_score` should hold afterwards. */
      updatedScore: number | null;
    }
  | { ok: false; code: 400 | 409; error: string };

/**
 * Decides what a resolution request is allowed to do.
 *
 * `previousScore` is the mark as it stands now; a resolution that does not move
 * the score keeps it, so the ticket still records what the student was given.
 */
export function planRecheckResolution(input: {
  currentStatus: string;
  nextStatus: ResolutionRequest;
  newScore: number | null;
  previousScore: number | null;
  maxMarks: number;
}): ResolutionPlan {
  if (isRecheckClosed(input.currentStatus)) {
    return {
      ok: false,
      code: 409,
      error: "This recheck is already closed. Ask the student to raise a new one if the mark is still wrong.",
    };
  }

  // Re-opening a ticket for review, or resolving it without a change, leaves the
  // mark alone.
  if (input.nextStatus !== "resolved_updated") {
    return { ok: true, appliesScore: false, updatedScore: input.previousScore };
  }

  const score = input.newScore;
  if (score === null || !Number.isFinite(score)) {
    return {
      ok: false,
      code: 400,
      error: "Enter the corrected score, or resolve the recheck as unchanged.",
    };
  }
  if (score < 0) {
    return { ok: false, code: 400, error: "A score cannot be negative." };
  }
  if (score > input.maxMarks) {
    return {
      ok: false,
      code: 400,
      error: `New score cannot exceed max marks (${input.maxMarks}).`,
    };
  }

  return { ok: true, appliesScore: true, updatedScore: score };
}
