import test from "node:test";
import assert from "node:assert/strict";

import { computeCourseResult, computeSemesterResults, ResultCourse, ResultMark } from "../src/lib/academics/results";
import { summariseAttendance, DEFAULT_ATTENDANCE_THRESHOLD } from "../src/lib/academics/attendance";

/**
 * H-31 and H-32.
 *
 * H-31: the grouped path kept exempt marks in the group, so a group with one
 * exempt assessment could never be "fully graded" and the course never earned
 * grade points — the student's SGPA silently dropped the course for good.
 *
 * H-32: the attendance summary wrote each row's threshold into a shared
 * variable, so a course with no threshold of its own was compared against the
 * previous row's, and the summary named whichever row came last.
 */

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

function groupedCourse(marks: ResultMark[]): ResultCourse {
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

const QUIZ = { groupId: "g-quiz", groupName: "Quizzes", groupWeightPct: 100, groupBestOf: null };

test("H-31 an exempt assessment does not stop a grouped course from completing", () => {
  const result = computeCourseResult(
    groupedCourse([
      mark({ assessmentId: "q1", score: 18, attendanceStatus: "present", ...QUIZ }),
      mark({ assessmentId: "q2", attendanceStatus: "exempt", ...QUIZ }),
      mark({ assessmentId: "q3", score: 18, attendanceStatus: "present", ...QUIZ }),
    ])
  );

  assert.equal(result.pct, 90, "the two graded quizzes average 90%");
  assert.equal(result.isComplete, true, "exempt work is not work still owed");
  assert.equal(result.grade, "O");
  assert.equal(result.gradePoints, 10, "a complete course earns grade points");
  assert.equal(result.assessedWeightPct, 100, "the whole group is assessed");
  assert.equal(result.gradedAssessments, 2);
  assert.equal(result.totalAssessments, 2, "exempt work is not counted as an assessment");
});

test("H-31 an exempt mark keeps its group's weight but not its own slot", () => {
  // Best 1 of 2 quizzes: with q2 exempt, q1 is the only rankable mark and the
  // group's 20% is carried by it alone rather than being halved.
  const result = computeCourseResult(
    groupedCourse([
      mark({ assessmentId: "q1", score: 16, attendanceStatus: "present", groupId: "g-q", groupName: "Quizzes", groupWeightPct: 20, groupBestOf: 1 }),
      mark({ assessmentId: "q2", attendanceStatus: "exempt", groupId: "g-q", groupName: "Quizzes", groupWeightPct: 20, groupBestOf: 1 }),
      mark({ assessmentId: "mid", maxMarks: 50, score: 40, attendanceStatus: "present", groupId: "g-mid", groupName: "Mid-Term", groupWeightPct: 80, groupBestOf: null }),
    ])
  );

  // 80% on the quiz group (16/20), 80% on the mid-term: 80 overall.
  assert.equal(result.pct, 80);
  assert.equal(result.isComplete, true);
  assert.equal(result.gradedAssessments, 2);
  assert.equal(result.totalAssessments, 2);
});

test("H-31 a course with only exempt marks still reports nothing rather than a fake grade", () => {
  const result = computeCourseResult(
    groupedCourse([
      mark({ assessmentId: "q1", attendanceStatus: "exempt", ...QUIZ }),
      mark({ assessmentId: "q2", attendanceStatus: "exempt", ...QUIZ }),
    ])
  );

  assert.equal(result.pct, null);
  assert.equal(result.isComplete, false);
  assert.equal(result.gradePoints, null);
});

test("H-31 a grouped course with an exempt mark now counts towards the semester SGPA", () => {
  const semester = computeSemesterResults([
    groupedCourse([
      mark({ assessmentId: "q1", score: 18, attendanceStatus: "present", ...QUIZ }),
      mark({ assessmentId: "q2", attendanceStatus: "exempt", ...QUIZ }),
    ]),
  ])[0];

  assert.equal(semester.sgpa, 10, "the course is complete, so its 10 points count");
  assert.equal(semester.creditsEarned, 4);
});

test("H-32 a course without its own threshold is measured against the default, not its neighbour's", () => {
  const summary = summariseAttendance([
    // 70% against a course-specific 80% threshold: short.
    { classesHeld: 10, classesAttended: 7, pct: 70, thresholdPct: 80 },
    // 76% with no threshold of its own: above the 75% default. The old loop
    // carried the 80 across and called this one short too.
    { classesHeld: 100, classesAttended: 76, pct: 76, thresholdPct: null },
  ]);

  assert.equal(summary.coursesBelowThreshold, 1);
  assert.equal(summary.threshold, DEFAULT_ATTENDANCE_THRESHOLD, "two different thresholds cannot be named as one");
});

test("H-32 the summary names a threshold only when every course uses the same one", () => {
  const agreeing = summariseAttendance([
    { classesHeld: 10, classesAttended: 9, pct: 90, thresholdPct: 80 },
    { classesHeld: 10, classesAttended: 85 / 10, pct: 85, thresholdPct: 80 },
  ]);
  assert.equal(agreeing.threshold, 80);
  assert.equal(agreeing.coursesBelowThreshold, 0);

  const empty = summariseAttendance([]);
  assert.equal(empty.threshold, DEFAULT_ATTENDANCE_THRESHOLD);
  assert.equal(empty.coursesBelowThreshold, 0);
});
