import test from "node:test";
import assert from "node:assert/strict";

import {
  attachPendingAssessments,
  computeCourseResult,
  computeSemesterResults,
  summariseLockedTerm,
  type ResultCourse,
  type ResultMark,
} from "../src/lib/academics/results";

/**
 * H-34: the publish snapshot rebuilt hollow course shells (no marks) and handed
 * them to `computeSemesterResults`, which recomputes every course from its
 * marks. Every shell scored null, nothing was complete, and the SGPA was null —
 * so `semester_results` never carried a final SGPA for any term.
 *
 * H-35: `loadStudentCourses` read the plan off `marks`, so an assessment nobody
 * had uploaded a cell for vanished from the course and the graded quiz became
 * the whole denominator: a course with one of four assessments graded was
 * complete, earned a grade, and entered the SGPA.
 */

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

// ---------------------------------------------------------------------------
// H-34 — SGPA off the locked course results
// ---------------------------------------------------------------------------

test("SGPA is credit-weighted across the locked, complete courses of a term", () => {
  const summary = summariseLockedTerm([
    { offeringId: A, credits: 4, gradePoints: 8, isComplete: true }, // A  = 8 points
    { offeringId: B, credits: 3, gradePoints: 9, isComplete: true }, // A+ = 9 points
  ]);
  assert.equal(summary.sgpa, 8.43); // (8*4 + 9*3) / 7 = 59/7
  assert.equal(summary.creditsEarned, 7);
});

test("A locked but incomplete course stays out of the SGPA", () => {
  const summary = summariseLockedTerm([
    { offeringId: A, credits: 4, gradePoints: 8, isComplete: true },
    { offeringId: B, credits: 3, gradePoints: null, isComplete: false },
  ]);
  assert.equal(summary.sgpa, 8);
  assert.equal(summary.creditsEarned, 4);
});

test("A fail counts in the SGPA and earns no credit", () => {
  const summary = summariseLockedTerm([
    { offeringId: A, credits: 4, gradePoints: 8, isComplete: true },
    { offeringId: B, credits: 4, gradePoints: 0, isComplete: true },
  ]);
  assert.equal(summary.sgpa, 4);
  assert.equal(summary.creditsEarned, 4);
});

test("NUMERIC credits and grade points arriving as strings still weight correctly", () => {
  const summary = summariseLockedTerm([
    { offeringId: A, credits: "4.0", gradePoints: "8", isComplete: true },
    { offeringId: B, credits: "3.0", gradePoints: "9", isComplete: true },
  ]);
  assert.equal(summary.sgpa, 8.43);
  assert.equal(summary.creditsEarned, 7);
});

test("No complete course means no SGPA, not a zero", () => {
  assert.deepEqual(summariseLockedTerm([]), { sgpa: null, creditsEarned: 0 });
  assert.deepEqual(
    summariseLockedTerm([{ offeringId: A, credits: 4, gradePoints: null, isComplete: false }]),
    { sgpa: null, creditsEarned: 0 }
  );
});

// ---------------------------------------------------------------------------
// H-35 — the whole plan counts, not just the assessments with a mark row
// ---------------------------------------------------------------------------

function mark(overrides: Partial<ResultMark> & { assessmentId: string }): ResultMark {
  return {
    assessmentTitle: overrides.assessmentId,
    maxMarks: 20,
    weightagePct: 0,
    score: null,
    attendanceStatus: "pending",
    ...overrides,
  };
}

const QUIZ = mark({ assessmentId: "quiz", assessmentTitle: "Quiz 1", maxMarks: 15, weightagePct: 15 });
const MID = mark({ assessmentId: "mid", assessmentTitle: "Mid-term", maxMarks: 25, weightagePct: 25 });
const END = mark({ assessmentId: "end", assessmentTitle: "End-sem", maxMarks: 40, weightagePct: 40 });
const ASSIGN = mark({ assessmentId: "assign", assessmentTitle: "Assignment", maxMarks: 20, weightagePct: 20 });

function course(marks: ResultMark[]): ResultCourse {
  return {
    offeringId: A,
    courseCode: "CS101",
    courseTitle: "Intro to Computing",
    credits: 4,
    courseType: "core",
    schoolCode: "SCDS",
    semester: "Fall 2026",
    sectionLabel: "Theory Sec 1",
    marks,
  };
}

test("One graded quiz out of four assessments is not a complete course", () => {
  const gradedQuiz = { ...QUIZ, score: 12, attendanceStatus: "present" as const };
  const result = computeCourseResult(course(attachPendingAssessments([gradedQuiz], [QUIZ, MID, END, ASSIGN])));

  assert.equal(result.totalAssessments, 4);
  assert.equal(result.gradedAssessments, 1);
  assert.equal(result.assessedWeightPct, 15);
  assert.equal(result.completedWeight, 15);
  assert.equal(result.remainingWeight, 85);
  assert.equal(result.isComplete, false);
  // An unfinished course earns no grade points in the SGPA, whatever letter the
  // partial percentage maps to.
  const [semester] = computeSemesterResults([course(attachPendingAssessments([gradedQuiz], [QUIZ, MID, END, ASSIGN]))]);
  assert.equal(semester.sgpa, null);
  assert.equal(semester.completedCourses, 0);
  assert.equal(semester.creditsInProgress, 4);
});

test("The same marks without the rest of the plan would have completed the course", () => {
  // The defect this pins: the plan used to be whatever had a mark row, so the
  // quiz carried 100% of the weight and the course was final at 12/15.
  const gradedQuiz = { ...QUIZ, score: 12, attendanceStatus: "present" as const };
  const broken = computeCourseResult(course([gradedQuiz]));

  assert.equal(broken.isComplete, true);
  assert.equal(broken.pct, 80);
  assert.equal(broken.grade, "A+");
});

test("Attaching the plan never duplicates an assessment the student already has", () => {
  const gradedQuiz = { ...QUIZ, score: 12, attendanceStatus: "present" as const };
  const merged = attachPendingAssessments([gradedQuiz], [QUIZ, MID]);

  assert.equal(merged.length, 2);
  assert.equal(merged.filter((m) => m.assessmentId === "quiz").length, 1);
  assert.equal(merged[0].score, 12); // the real mark, not the pending placeholder
});

test("A fully graded plan still completes and scores", () => {
  const marks = [
    { ...QUIZ, score: 15, attendanceStatus: "present" as const },
    { ...MID, score: 20, attendanceStatus: "present" as const },
    { ...END, score: 32, attendanceStatus: "present" as const },
    { ...ASSIGN, score: 16, attendanceStatus: "present" as const },
  ];
  const result = computeCourseResult(course(attachPendingAssessments(marks, [QUIZ, MID, END, ASSIGN])));

  assert.equal(result.isComplete, true);
  assert.equal(result.assessedWeightPct, 100);
  assert.equal(result.remainingWeight, 0);
  assert.equal(result.pct, 83); // 15 + 20 + 32 + 16 = 83
  assert.equal(result.grade, "A+");
  assert.equal(result.gradePoints, 9);
});

test("A grouped course missing a whole group is not complete either", () => {
  const quizGroup = { ...QUIZ, groupId: "g1", groupWeightPct: 40, groupBestOf: 1 };
  const endGroup = { ...END, groupId: "g2", groupWeightPct: 60, groupBestOf: 1 };
  const gradedQuiz = { ...quizGroup, score: 12, attendanceStatus: "present" as const };

  const result = computeCourseResult(course(attachPendingAssessments([gradedQuiz], [quizGroup, endGroup])));

  assert.equal(result.isComplete, false);
  assert.equal(result.remainingWeight, 60);
});

test("An exempt assessment the plan adds does not block completion", () => {
  const exempt = mark({ assessmentId: "exempt", assessmentTitle: "Orientation", weightagePct: 0 });
  const marks = [
    { ...QUIZ, score: 15, attendanceStatus: "present" as const },
    { ...exempt, attendanceStatus: "exempt" as const },
  ];
  const result = computeCourseResult(course(attachPendingAssessments(marks, [QUIZ, exempt])));

  assert.equal(result.isComplete, true);
  assert.equal(result.remainingWeight, 0);
});
