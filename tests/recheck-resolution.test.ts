import test from "node:test";
import assert from "node:assert/strict";

import {
  isRecheckClosed,
  planRecheckResolution,
} from "../src/lib/academics/recheckResolution";

/**
 * H-46: `POST /api/faculty/recheck` never looked at the ticket's current status
 * and never checked the mark write. Resolving an already-resolved ticket wrote
 * the first resolution's score back as `previous_score`, emailed the student
 * again, and deleted the offering's locked snapshot; and when the mark write
 * itself failed (`trg_mark_enrolment` refuses a mark whose enrolment is gone) the
 * ticket still said "resolved updated" with a score the database never held.
 */

test("H-46 every resolved state is closed, the two working states are not", () => {
  assert.equal(isRecheckClosed("resolved_updated"), true);
  assert.equal(isRecheckClosed("resolved_unchanged"), true);
  assert.equal(isRecheckClosed("rejected"), true);
  assert.equal(isRecheckClosed("open"), false);
  assert.equal(isRecheckClosed("under_review"), false);
});

test("H-46 a closed ticket cannot be resolved a second time", () => {
  for (const currentStatus of ["resolved_updated", "resolved_unchanged", "rejected"]) {
    const plan = planRecheckResolution({
      currentStatus,
      nextStatus: "resolved_updated",
      newScore: 9,
      previousScore: 8,
      maxMarks: 10,
    });
    assert.equal(plan.ok, false);
    if (!plan.ok) {
      assert.equal(plan.code, 409);
      assert.match(plan.error, /already closed/i);
    }
  }
});

test("H-46 an open ticket resolves and the new score is what gets written", () => {
  const plan = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "resolved_updated",
    newScore: 9,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.equal(plan.appliesScore, true);
    assert.equal(plan.updatedScore, 9);
  }
});

test("H-46 a ticket under review can still be resolved", () => {
  const plan = planRecheckResolution({
    currentStatus: "under_review",
    nextStatus: "resolved_unchanged",
    newScore: null,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.equal(plan.appliesScore, false);
    // The ticket still records the score the student holds.
    assert.equal(plan.updatedScore, 6);
  }
});

test("H-46 moving a ticket to under review never touches the mark", () => {
  const plan = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "under_review",
    newScore: 9,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.equal(plan.appliesScore, false);
    assert.equal(plan.updatedScore, 6);
  }
});

test("H-46 resolved_updated without a score is a 400, not a silent no-change", () => {
  const plan = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "resolved_updated",
    newScore: null,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(plan.ok, false);
  if (!plan.ok) assert.equal(plan.code, 400);
});

test("H-46 the score must sit inside the assessment's marks", () => {
  const tooHigh = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "resolved_updated",
    newScore: 11,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(tooHigh.ok, false);
  if (!tooHigh.ok) {
    assert.equal(tooHigh.code, 400);
    assert.match(tooHigh.error, /max marks \(10\)/);
  }

  const atMax = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "resolved_updated",
    newScore: 10,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(atMax.ok, true);

  const negative = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "resolved_updated",
    newScore: -1,
    previousScore: 6,
    maxMarks: 10,
  });
  assert.equal(negative.ok, false);
});

test("H-46 a mark that was never scored stays null when the ticket is resolved unchanged", () => {
  const plan = planRecheckResolution({
    currentStatus: "open",
    nextStatus: "resolved_unchanged",
    newScore: null,
    previousScore: null,
    maxMarks: 20,
  });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.equal(plan.updatedScore, null);
    assert.equal(plan.appliesScore, false);
  }
});
