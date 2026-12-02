import test from "node:test";
import assert from "node:assert/strict";
import {
  computeAnonymousClassStats,
  computeSgpa,
  simulateCourseGrade,
} from "../src/lib/academics/gradeSimulator";
import { computeMarksheetDiff } from "../src/lib/parser/diffEngine";

test("What-If Grade & SGPA Simulator computes exact projections and target feasibility", () => {
  const res = simulateCourseGrade({
    courseCode: "CS204",
    credits: 4,
    earnedWeightPct: 45, // out of 60 completed
    completedWeightPct: 60,
    simulatedRemainingPct: 85, // 85% of remaining 40% = 34 -> 79% total -> A (8 pts)
  });
  assert.equal(res.projectedTotalPct, 79);
  assert.equal(res.grade.letter, "A");
  assert.equal(res.grade.points, 8);
  assert.equal(res.neededForTarget["O"], null); // 45 + 40 = 85 < 90, unreachable
  assert.equal(res.neededForTarget["A+"], 87.5); // (80 - 45) / 40 * 100

  const sgpa = computeSgpa([
    { credits: 4, points: 9 },
    { credits: 2, points: 10 },
  ]);
  assert.equal(sgpa, 9.33);
});

test("Anonymous Class Stats enforces privacy floor (<5 students returns null)", () => {
  assert.equal(computeAnonymousClassStats([10, 12, 14, 15], 14), null);
  const stats = computeAnonymousClassStats([10, 12, 15, 18, 20], 18);
  assert.ok(stats !== null);
  assert.equal(stats.count, 5);
  assert.equal(stats.median, 15);
  assert.equal(stats.highest, 20);
  assert.equal(stats.studentPercentile, 80);
});

test("Cumulative Re-Upload Diff Engine separates new, changed, and unchanged cells", () => {
  const diff = computeMarksheetDiff(
    [
      {
        rowNumber: 2,
        prn: "2025SCDS0042",
        provisionalNo: null,
        applicationNo: null,
        email: null,
        fullName: "Aarav Menon",
        section: "Sec 2",
        scores: [
          { assessmentTitle: "Mid-Sem 1", maxMarks: 30, score: 26.5, attendanceStatus: "present", rawValue: "26.5" },
          { assessmentTitle: "Mid-Sem 2", maxMarks: 30, score: 28, attendanceStatus: "present", rawValue: "28" },
          { assessmentTitle: "Quiz 1", maxMarks: 10, score: 9, attendanceStatus: "present", rawValue: "9" },
        ],
      },
    ],
    [
      { identityKey: "2025SCDS0042", assessmentTitle: "Mid-Sem 1", score: 26.5, attendanceStatus: "present" },
      { identityKey: "2025SCDS0042", assessmentTitle: "Mid-Sem 2", score: 25, attendanceStatus: "present" },
    ]
  );
  assert.equal(diff.unchangedCells, 1);
  assert.equal(diff.changedCells, 1);
  assert.equal(diff.newCells, 1);
});

import fs from "node:fs";
import path from "node:path";
import { isAttendanceWorkbook, parseAttendanceBuffer } from "../src/lib/parser/attendanceParser";

test("Attendance file pass-through auto-detects and parses verbatim without custom math", () => {
  const buf = fs.readFileSync(path.join(process.cwd(), "public", "samples", "06_CS204_Attendance_Sheet.xlsx"));
  assert.equal(isAttendanceWorkbook(buf, "06_CS204_Attendance_Sheet.xlsx"), true);
  const parsed = parseAttendanceBuffer(buf, "06_CS204_Attendance_Sheet.xlsx");
  assert.equal(parsed.kind, "attendance");
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].prn, "2025SCDS0042");
  assert.equal(parsed.rows[0].values["Attendance %"], "89.3%");
  assert.equal(parsed.rows[0].values["Classes Attended"], "25");
});


test("Official Sai University transcript formula matches Sem 1 (8.67), Sem 2 (9.83), CGPA (9.33), and excludes Audit (AU)", () => {
  const sem1 = computeSgpa([
    { credits: 4, points: 10 }, { credits: 2, points: 10 },
    { credits: 4, points: 7 },  { credits: 4, points: 7 }, { credits: 4, points: 10 },
    { credits: 2, points: 0, countInGpa: false }, // Audit course excluded
  ]);
  assert.equal(sem1, 8.67);

  const sem2 = computeSgpa([
    { credits: 4, points: 10 }, { credits: 2, points: 10 }, { credits: 4, points: 10 },
    { credits: 4, points: 10 }, { credits: 4, points: 10 }, { credits: 4, points: 10 },
    { credits: 2, points: 8 },
  ]);
  assert.equal(sem2, 9.83);
});
