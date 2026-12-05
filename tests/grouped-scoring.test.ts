import test from "node:test";
import assert from "node:assert/strict";

import { computeCourseResult, computeSemesterResults, ResultCourse, ResultMark } from "../src/lib/academics/results";

/**
 * The grouped ("best 2 of 4 quizzes = 20%") path. These tests pin the defects
 * H-11 fixed: a course scored by group must report the same fields the flat
 * path does, must not call a half-graded group complete, and must not average a
 * best-of-N group over slots the student has not filled yet.
 */

function mark(overrides: Partial<ResultMark> & { assessmentId: string }): ResultMark {
  return {
    assessmentTitle: overrides.assessmentId,
    maxMarks: 10,
    weightagePct: 0,
    score: null,
    attendanceStatus: "pending",
    ...overrides,
  };
}

function grouped(marks: ResultMark[]): ResultCourse {
  return {
    offeringId: "o1",
    courseCode: "CS204",
    courseTitle: "Foundations of Data Engineering",
    credits: 4,
    courseType: "core",
    schoolCode: "SCDS",
    semester: "Fall 2026",
    sectionLabel: "Theory Sec 2",
    marks,
  };
}

const QUIZ = { groupId: "g-quiz", groupName: "Quizzes", groupWeightPct: 20, groupBestOf: 2 };
const MID = { groupId: "g-mid", groupName: "Mid-Term", groupWeightPct: 30, groupBestOf: null };
const END = { groupId: "g-end", groupName: "End-Sem", groupWeightPct: 50, groupBestOf: null };

function fullPlan(): ResultMark[] {
  return [
    mark({ assessmentId: "q1", maxMarks: 10, score: 10, attendanceStatus: "present", ...QUIZ }),
    mark({ assessmentId: "q2", maxMarks: 10, score: 8, attendanceStatus: "present", ...QUIZ }),
    mark({ assessmentId: "q3", maxMarks: 10, score: 6, attendanceStatus: "present", ...QUIZ }),
    mark({ assessmentId: "q4", maxMarks: 10, score: 4, attendanceStatus: "present", ...QUIZ }),
    mark({ assessmentId: "mid", maxMarks: 50, score: 45, attendanceStatus: "present", ...MID }),
    mark({ assessmentId: "end", maxMarks: 100, score: 80, attendanceStatus: "present", ...END }),
  ];
}

test("Grouped course averages the best N of a group and weights each group once", () => {
  // Quizzes: best 2 of (10, 8, 6, 4) = 90% -> 18 of 20
  // Mid: 45/50 = 90% -> 27 of 30. End: 80/100 = 80% -> 40 of 50.
  const result = computeCourseResult(grouped(fullPlan()));
  assert.equal(result.pct, 85);
  assert.equal(result.grade, "A+");
  assert.equal(result.gradePoints, 9);
  assert.equal(result.isComplete, true);
  assert.equal(result.assessedWeightPct, 100);
  assert.equal(result.completedWeight, 100);
  assert.equal(result.remainingWeight, 0);
});

test("Grouped course reports the assessment counts the semester SGPA needs", () => {
  const result = computeCourseResult(grouped(fullPlan()));
  assert.equal(result.gradedAssessments, 6);
  assert.equal(result.totalAssessments, 6);
  assert.equal(result.marks.length, 6);

  const semester = computeSemesterResults([grouped(fullPlan())]);
  // gradedAssessments was undefined before, so the course never reached the
  // provisional SGPA of an unfinished term.
  assert.equal(semester[0].provisionalSgpa, 9);
});

test("A group with an ungraded assessment is not complete, and only its graded share counts as assessed", () => {
  const marks = fullPlan();
  marks[2].score = null;
  marks[2].attendanceStatus = "pending";
  marks[3].score = null;
  marks[3].attendanceStatus = "pending";

  const result = computeCourseResult(grouped(marks));
  assert.equal(result.isComplete, false);
  assert.equal(result.gradePoints, null);
  // Quizzes are half graded (2 of 4 = 10 of its 20); mid and end are complete,
  // so 90 of the course's 100 marks-by-weight has been assessed.
  assert.equal(result.assessedWeightPct, 90);
  assert.equal(result.remainingWeight, 10);
  assert.equal(result.gradedAssessments, 4);
});

test("A best-of-N group graded in part is not averaged over empty slots", () => {
  // One quiz graded at 100%, the second slot still to come.
  const marks = [
    mark({ assessmentId: "q1", maxMarks: 10, score: 10, attendanceStatus: "present", ...QUIZ }),
    mark({ assessmentId: "q2", maxMarks: 10, score: null, attendanceStatus: "pending", ...QUIZ }),
    mark({ assessmentId: "q3", maxMarks: 10, score: null, attendanceStatus: "pending", ...QUIZ }),
    mark({ assessmentId: "q4", maxMarks: 10, score: null, attendanceStatus: "pending", ...QUIZ }),
  ];
  const result = computeCourseResult(grouped(marks));
  // 100% earned so far, not 50% because a second slot has not been filled.
  assert.equal(result.pct, 100);
  assert.equal(result.isComplete, false);
});

test("A group with no weight is a broken plan: it is not silently dropped", () => {
  const marks = [
    mark({ assessmentId: "a1", maxMarks: 100, score: 100, attendanceStatus: "present", groupId: "g-a", groupWeightPct: 100, groupBestOf: null }),
    mark({ assessmentId: "b1", maxMarks: 10, score: 0, attendanceStatus: "present", groupId: "g-b", groupWeightPct: null, groupBestOf: null }),
  ];
  const result = computeCourseResult(grouped(marks));
  // The weighted group would otherwise report 100% and call the course complete.
  assert.equal(result.isComplete, false);
  assert.equal(result.gradePoints, null);
});

test("A group's weight is read from any member, not only the first one", () => {
  const marks = [
    mark({ assessmentId: "q1", maxMarks: 10, score: 10, attendanceStatus: "present", groupId: "g-quiz", groupWeightPct: null, groupBestOf: 2 }),
    mark({ assessmentId: "q2", maxMarks: 10, score: 10, attendanceStatus: "present", ...QUIZ }),
    mark({ assessmentId: "mid", maxMarks: 50, score: 50, attendanceStatus: "present", ...MID }),
    mark({ assessmentId: "end", maxMarks: 100, score: 100, attendanceStatus: "present", ...END }),
  ];
  const result = computeCourseResult(grouped(marks));
  assert.equal(result.pct, 100);
  assert.equal(result.isComplete, true);
});

test("A withheld assessment keeps a grouped course incomplete and ungraded", () => {
  const marks = fullPlan();
  marks[5].attendanceStatus = "withheld";
  marks[5].score = null;

  const result = computeCourseResult(grouped(marks));
  assert.equal(result.grade, "I");
  assert.equal(result.gradePoints, null);
  assert.equal(result.isComplete, false);
});
