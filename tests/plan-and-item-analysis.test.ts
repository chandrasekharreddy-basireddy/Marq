import test from "node:test";
import assert from "node:assert/strict";

import { duplicateAssessmentTitles } from "../src/lib/academics/planTitles";
import { computeItemAnalysis, AssessmentCell } from "../src/lib/academics/itemAnalysis";

/**
 * H-44 and H-45.
 *
 * H-44: a plan that named the same assessment in two groups moved the same row
 * twice — the later group took it, the earlier one was saved empty, its weight
 * left the course total and the course could never be complete again.
 *
 * H-45: the analytics pass rate was worked out over submitted scores only, so
 * every absent student dropped out of the denominator and a class with half its
 * students absent reported a 100% pass rate.
 */

function cell(attendanceStatus: string, score: number | null = null): AssessmentCell {
  return { attendanceStatus, score };
}

// ---- H-44 -----------------------------------------------------------------

test("a plan with unique titles is accepted", () => {
  assert.deepEqual(duplicateAssessmentTitles(["Quiz 1", "Quiz 2", "Mid-Term"]), []);
});

test("the same title in two groups is caught", () => {
  const dupes = duplicateAssessmentTitles(["Quiz 1", "Quiz 2", "Quiz 1"]);
  assert.deepEqual(dupes, ["Quiz 1"]);
});

test("the same title twice inside one group is caught", () => {
  assert.equal(duplicateAssessmentTitles(["Lab 1", "Lab 1"]).length, 1);
});

test("case and whitespace variants are the same assessment", () => {
  const dupes = duplicateAssessmentTitles(["Quiz 1", "  quiz   1 "]);
  assert.equal(dupes.length, 1);
  assert.equal(dupes[0].trim().toLowerCase().replace(/\s+/g, " "), "quiz 1");
});

test("a duplicate is reported once, not once per repeat", () => {
  assert.deepEqual(duplicateAssessmentTitles(["A", "A", "A", "A"]), ["A"]);
});

// ---- H-45 -----------------------------------------------------------------

test("an absent student counts against the pass rate", () => {
  const analysis = computeItemAnalysis(
    [cell("present", 80), cell("present", 50), cell("present", 30), cell("absent"), cell("absent")],
    100,
    5
  );

  assert.equal(analysis.graded, 5);
  assert.equal(analysis.absent, 2);
  // 80 and 50 pass; the two absences are zeros. The old code read 2/3 = 66.7.
  assert.equal(analysis.passRatePct, 40);
  // The distribution still describes the marks that were submitted.
  assert.equal(analysis.meanPct, 53.3);
  assert.equal(analysis.medianPct, 50);
  assert.equal(analysis.highestPct, 80);
  assert.equal(analysis.lowestPct, 30);
  assert.equal(analysis.notGraded, 0);
});

test("a fully present class is unchanged", () => {
  const analysis = computeItemAnalysis([cell("present", 80), cell("present", 35), cell("present", 100)], 100, 3);
  assert.equal(analysis.graded, 3);
  assert.equal(analysis.absent, 0);
  assert.equal(analysis.passRatePct, 66.7);
  assert.equal(analysis.notGraded, 0);
});

test("an all-absent assessment has a zero pass rate, not a null one", () => {
  const analysis = computeItemAnalysis([cell("absent"), cell("absent")], 20, 2);
  assert.equal(analysis.graded, 2);
  assert.equal(analysis.passRatePct, 0);
  assert.equal(analysis.meanPct, null);
});

test("an exempt student is in no denominator at all", () => {
  const analysis = computeItemAnalysis([cell("present", 90), cell("present", 95), cell("exempt")], 100, 3);
  assert.equal(analysis.graded, 2);
  assert.equal(analysis.exempt, 1);
  assert.equal(analysis.passRatePct, 100);
  assert.equal(analysis.notGraded, 1);
});

test("a pending cell is neither graded nor in the pass rate", () => {
  const analysis = computeItemAnalysis([cell("present", 60), cell("pending")], 100, 2);
  assert.equal(analysis.graded, 1);
  assert.equal(analysis.passRatePct, 100);
  assert.equal(analysis.notGraded, 1);
});

test("marks for a student the roster does not list cannot make notGraded negative", () => {
  const analysis = computeItemAnalysis(
    [cell("present", 70), cell("present", 80), cell("present", 90)],
    100,
    1
  );
  assert.equal(analysis.graded, 3);
  assert.equal(analysis.notGraded, 0);
});

test("an empty assessment reports nulls and the whole roster ungraded", () => {
  const analysis = computeItemAnalysis([], 50, 12);
  assert.equal(analysis.graded, 0);
  assert.equal(analysis.notGraded, 12);
  assert.equal(analysis.passRatePct, null);
  assert.equal(analysis.meanPct, null);
  assert.equal(analysis.medianPct, null);
  assert.deepEqual(
    analysis.buckets.map((b) => b.count),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  );
});

test("buckets place a full score in the last bucket and a zero in the first", () => {
  const analysis = computeItemAnalysis([cell("present", 100), cell("present", 0)], 100, 2);
  assert.equal(analysis.buckets[0].count, 1);
  assert.equal(analysis.buckets[9].count, 1);
  assert.equal(analysis.buckets[9].label, "90-100");
});

test("a missing maximum falls back to 100 rather than dividing by zero", () => {
  const analysis = computeItemAnalysis([cell("present", 50)], 0, 1);
  assert.equal(analysis.meanPct, 50);
  assert.equal(analysis.passRatePct, 100);
});
