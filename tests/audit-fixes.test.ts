import test from "node:test";
import assert from "node:assert/strict";

import { computeCourseResult, ResultCourse, ResultMark } from "../src/lib/academics/results";
import { isAttendanceWorkbook } from "../src/lib/parser/attendanceParser";
import { canManageStaff } from "../src/lib/auth/permissions";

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

function course(marks: ResultMark[]): ResultCourse {
  return {
    offeringId: "00000000-0000-4000-8000-000000000001",
    courseCode: "CS301",
    courseTitle: "Systems",
    credits: 4,
    courseType: "core",
    schoolCode: "SCDS",
    semester: "Fall 2026",
    sectionLabel: "Sec 1",
    marks,
  };
}

const FULL_GROUP = { groupId: "g-all", groupName: "All", groupWeightPct: 100, groupBestOf: null };

test("Mixed grouped and ungrouped non-exempt assessments keep course incomplete", () => {
  const result = computeCourseResult(
    course([
      mark({ assessmentId: "g1", maxMarks: 100, score: 90, attendanceStatus: "present", ...FULL_GROUP }),
      mark({ assessmentId: "u1", maxMarks: 50, score: null, attendanceStatus: "pending", groupId: null }),
    ])
  );
  assert.equal(result.isComplete, false);
  assert.equal(result.gradePoints, null);
});

test("Mixed grouped and exempt ungrouped assessments still complete cleanly", () => {
  const result = computeCourseResult(
    course([
      mark({ assessmentId: "g1", maxMarks: 100, score: 90, attendanceStatus: "present", ...FULL_GROUP }),
      mark({ assessmentId: "u-ex", maxMarks: 10, score: null, attendanceStatus: "exempt", groupId: null }),
    ])
  );
  assert.equal(result.isComplete, true);
  assert.equal(result.pct, 90);
  assert.equal(result.grade, "O");
  assert.equal(result.gradePoints, 10);
});

test("Grouped course does not treat present mark with null score as 0%", () => {
  const result = computeCourseResult(
    course([
      mark({ assessmentId: "g1", maxMarks: 100, score: 80, attendanceStatus: "present", groupId: "g1", groupName: "A", groupWeightPct: 50, groupBestOf: null }),
      mark({ assessmentId: "g2", maxMarks: 100, score: null, attendanceStatus: "present", groupId: "g2", groupName: "B", groupWeightPct: 50, groupBestOf: null }),
    ])
  );
  assert.equal(result.isComplete, false);
  assert.equal(result.gradedAssessments, 1);
  assert.equal(result.pct, 40);
});

test("Grouped course with zero graded marks returns null pct and null grade", () => {
  const result = computeCourseResult(
    course([
      mark({ assessmentId: "g1", maxMarks: 100, score: null, attendanceStatus: "pending", ...FULL_GROUP }),
    ])
  );
  assert.equal(result.pct, null);
  assert.equal(result.grade, null);
  assert.equal(result.gradePoints, null);
  assert.equal(result.isComplete, false);
});

test("Grouped course with only withheld mark keeps grade I and null pct", () => {
  const result = computeCourseResult(
    course([
      mark({ assessmentId: "g1", maxMarks: 100, score: null, attendanceStatus: "withheld", ...FULL_GROUP }),
    ])
  );
  assert.equal(result.pct, null);
  assert.equal(result.grade, "I");
  assert.equal(result.gradePoints, null);
  assert.equal(result.isComplete, false);
});

test("isAttendanceWorkbook returns false on corrupt non-spreadsheet buffer", () => {
  const corrupt = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]);
  assert.equal(isAttendanceWorkbook(corrupt, "scores.xlsx"), false);
});

test("canManageStaff restricts staff directory writes to admin only", () => {
  assert.equal(canManageStaff("admin"), true);
  assert.equal(canManageStaff("exam_cell"), false);
  assert.equal(canManageStaff("dean"), false);
  assert.equal(canManageStaff("faculty"), false);
  assert.equal(canManageStaff("ta"), false);
  assert.equal(canManageStaff("student"), false);
});
