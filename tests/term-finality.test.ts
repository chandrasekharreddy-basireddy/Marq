import test from "node:test";
import assert from "node:assert/strict";

import { isTermFinal } from "../src/lib/academics/results";

/**
 * H-30: `semester_results.is_complete` / `sgpa` were stamped final as soon as a
 * single course had a locked, complete result. One published subject out of
 * four is not a finished term, and the transcript then showed an official SGPA
 * computed from a subset of the semester.
 */

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const C = "33333333-3333-3333-3333-333333333333";

test("A term with one of three courses locked is not final", () => {
  assert.equal(isTermFinal([A, B, C], [{ offeringId: A, isComplete: true }]), false);
});

test("A term is final only when every enrolled course is locked and complete", () => {
  assert.equal(
    isTermFinal(
      [A, B],
      [
        { offeringId: A, isComplete: true },
        { offeringId: B, isComplete: true },
      ]
    ),
    true
  );
});

test("A locked but incomplete course keeps the term open", () => {
  // The mid-term is published, the end-sem is not: the course result exists but
  // its weight is still open, so the term is still being assessed.
  assert.equal(
    isTermFinal(
      [A, B],
      [
        { offeringId: A, isComplete: true },
        { offeringId: B, isComplete: false },
      ]
    ),
    false
  );
});

test("An extra locked course from another term does not make a term final", () => {
  // Only what the student is enrolled in for this term counts.
  assert.equal(isTermFinal([A], [{ offeringId: B, isComplete: true }]), false);
});

test("No enrolments means no final term", () => {
  assert.equal(isTermFinal([], [{ offeringId: A, isComplete: true }]), false);
});
