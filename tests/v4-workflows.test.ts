import test from "node:test";
import assert from "node:assert/strict";

import {
  buildStudentResults,
  computeCourseResult,
  computeDegreeAudit,
  computeSemesterResults,
  ResultCourse,
} from "../src/lib/academics/results";
import {
  computeShortage,
  parseAttendanceNumbers,
  summariseAttendance,
} from "../src/lib/academics/attendance";

function course(overrides: Partial<ResultCourse> = {}): ResultCourse {
  return {
    offeringId: "o1",
    courseCode: "CS204",
    courseTitle: "Foundations of Data Engineering",
    credits: 4,
    courseType: "core",
    schoolCode: "SCDS",
    semester: "Fall 2026",
    sectionLabel: "Theory Sec 2",
    marks: [],
    ...overrides,
  };
}

test("Course result uses weightage, scores absences as zero and ignores exempt work", () => {
  const result = computeCourseResult(
    course({
      marks: [
        { assessmentId: "a1", assessmentTitle: "Quiz 1", maxMarks: 10, weightagePct: 20, score: 9, attendanceStatus: "present" },
        { assessmentId: "a2", assessmentTitle: "Mid-Sem", maxMarks: 30, weightagePct: 30, score: null, attendanceStatus: "absent" },
        { assessmentId: "a3", assessmentTitle: "Project", maxMarks: 40, weightagePct: 50, score: null, attendanceStatus: "exempt" },
      ],
    })
  );

  // Quiz carries 20 weight at 90% -> 18 of 50 counted weight (project is exempt).
  assert.equal(result.completedWeight, 50);
  assert.equal(result.remainingWeight, 0);
  assert.equal(result.pct, 36); // 18 / 50
  assert.equal(result.isComplete, true);
  assert.equal(result.grade, "F"); // 36% is below the P cutoff of 40
  assert.equal(result.totalAssessments, 3);
  assert.equal(result.gradedAssessments, 2);
});

test("In-progress course reports remaining weight and what each grade still needs", () => {
  const result = computeCourseResult(
    course({
      marks: [
        { assessmentId: "a1", assessmentTitle: "Quiz 1", maxMarks: 10, weightagePct: 25, score: 8, attendanceStatus: "present" },
        { assessmentId: "a2", assessmentTitle: "End-Sem", maxMarks: 40, weightagePct: 75, score: null, attendanceStatus: "pending" },
      ],
    })
  );

  assert.equal(result.isComplete, false);
  assert.equal(result.completedWeight, 25);
  assert.equal(result.remainingWeight, 75);
  assert.equal(result.pct, 20); // 20 of 100 so far, rest treated as zero
  assert.equal(result.completedPct, 80); // 80% on what has been graded
  // The dashboard bar reads the graded share of the plan, not the whole plan:
  // 25 of 100 has been assessed, not all of it.
  assert.equal(result.assessedWeightPct, 25);

  const targetO = result.targets.find((t) => t.letter === "O");
  // Needs 90 overall: (90 - 20) / 75 = 93.33% on the remaining 75.
  assert.ok(targetO && targetO.neededPct !== null);
  assert.equal(Math.round(targetO.neededPct as number), 93);
});

test("When no weightage is set, max marks act as the weight", () => {
  const result = computeCourseResult(
    course({
      marks: [
        { assessmentId: "a1", assessmentTitle: "Lab 1", maxMarks: 10, weightagePct: 0, score: 9, attendanceStatus: "present" },
        { assessmentId: "a2", assessmentTitle: "Viva", maxMarks: 30, weightagePct: 0, score: 15, attendanceStatus: "present" },
      ],
    })
  );
  // (9/10*10 + 15/30*30) / 40 = (9 + 15) / 40 = 60%
  assert.equal(result.pct, 60);
  assert.equal(result.grade, "B+");
  assert.equal(result.isComplete, true);
  // Weights fell back to raw maxima (10 + 30 = 40); both are graded, so the
  // whole course counts as assessed.
  assert.equal(result.assessedWeightPct, 100);
});

test("A withheld mark keeps its weight, blocks completion and earns nothing", () => {
  const result = computeCourseResult(
    course({
      marks: [
        { assessmentId: "a1", assessmentTitle: "Quiz 1", maxMarks: 10, weightagePct: 40, score: 9, attendanceStatus: "present" },
        { assessmentId: "a2", assessmentTitle: "Mid-Sem", maxMarks: 40, weightagePct: 60, score: 32, attendanceStatus: "withheld" },
      ],
    })
  );

  assert.equal(result.isComplete, false);
  assert.equal(result.grade, "I");
  assert.equal(result.gradePoints, null);
  // 36 of 100 so far — the withheld 60 still holds its weight open.
  assert.equal(result.pct, 36);
  assert.equal(result.completedWeight, 40);
  assert.equal(result.remainingWeight, 60);
  assert.equal(result.assessedWeightPct, 40);
});

test("Semester SGPA is credit-weighted over complete courses and CGPA spans semesters", () => {
  const courses: ResultCourse[] = [
    course({
      offeringId: "o1", courseCode: "CS204", credits: 4, semester: "Fall 2026",
      marks: [{ assessmentId: "a1", assessmentTitle: "Final", maxMarks: 100, weightagePct: 100, score: 95, attendanceStatus: "present" }],
    }),
    course({
      offeringId: "o2", courseCode: "CS201", credits: 2, courseType: "lab", semester: "Fall 2026",
      marks: [{ assessmentId: "b1", assessmentTitle: "Final", maxMarks: 100, weightagePct: 100, score: 75, attendanceStatus: "present" }],
    }),
    course({
      offeringId: "o3", courseCode: "CS208", credits: 4, semester: "Spring 2027",
      marks: [{ assessmentId: "c1", assessmentTitle: "Final", maxMarks: 100, weightagePct: 100, score: 85, attendanceStatus: "present" }],
    }),
  ];

  const semesters = computeSemesterResults(courses);
  assert.equal(semesters.length, 2);
  // Newest first: Spring 2027 then Fall 2026.
  assert.equal(semesters[0].semester, "Spring 2027");
  assert.equal(semesters[0].sgpa, 9); // 85% -> A+ -> 9 points

  // Fall: 95% -> O (10) at 4 credits, 75% -> A (8) at 2 credits => 56/6
  assert.equal(semesters[1].sgpa, 9.33);
  assert.equal(semesters[1].creditsEarned, 6);

  const results = buildStudentResults(courses);
  // CGPA over all 10 credits: (10*4 + 8*2 + 9*4) / 10 = 9.2
  assert.equal(results.cgpa, 9.2);
});

test("Degree audit buckets credits by course type and never counts in-progress work as earned", () => {
  const courses: ResultCourse[] = [
    course({
      offeringId: "o1", credits: 4, courseType: "core",
      marks: [{ assessmentId: "a1", assessmentTitle: "Final", maxMarks: 100, weightagePct: 100, score: 80, attendanceStatus: "present" }],
    }),
    course({
      offeringId: "o2", credits: 2, courseType: "lab",
      marks: [{ assessmentId: "b1", assessmentTitle: "Final", maxMarks: 100, weightagePct: 100, score: 70, attendanceStatus: "present" }],
    }),
    course({
      offeringId: "o3", credits: 3, courseType: "open_elective",
      marks: [{ assessmentId: "c1", assessmentTitle: "Final", maxMarks: 100, weightagePct: 100, score: null, attendanceStatus: "pending" }],
    }),
  ];

  const audit = computeDegreeAudit(courses);
  const core = audit.buckets.find((b) => b.key === "core");
  const lab = audit.buckets.find((b) => b.key === "lab");
  const minor = audit.buckets.find((b) => b.key === "minor");

  assert.equal(core?.earned, 4);
  assert.equal(lab?.earned, 2);
  assert.equal(minor?.earned, 0);
  assert.equal(minor?.inProgress, 3);
  assert.equal(audit.totalCreditsEarned, 6);
  assert.equal(audit.targetCredits, 120);
});

test("Attendance numbers are read from real sheet headers, including formatted percentages", () => {
  const parsed = parseAttendanceNumbers({
    "Classes Held": "28",
    "Classes Attended": "25",
    "Attendance %": "89.3%",
    Remarks: "On-Duty (1)",
  });
  assert.equal(parsed.classesHeld, 28);
  assert.equal(parsed.classesAttended, 25);
  assert.equal(parsed.pct, 89.3);

  const computed = parseAttendanceNumbers({ "Total Classes": "40", "Sessions Attended": "30" });
  assert.equal(computed.pct, 75);

  const empty = parseAttendanceNumbers({ "Classes Held": "—", "Classes Attended": "—" });
  assert.equal(empty.pct, null);
});

test("Shortage maths tells a student exactly how many classes to attend", () => {
  // 25 of 40 = 62.5%, needs 75%: (0.75*40 - 25) / 0.25 = 20 more classes.
  const short = computeShortage(40, 25, 62.5, 75);
  assert.equal(short.isShort, true);
  assert.equal(short.classesNeeded, 20);

  // 39 of 50 = 78%: can miss 2 more (39 - 0.75*50)/0.75 = 2
  const safe = computeShortage(50, 39, 78, 75);
  assert.equal(safe.isShort, false);
  assert.equal(safe.classesCanMiss, 2);

  const unknown = computeShortage(null, null, null, 75);
  assert.equal(unknown.isShort, false);
});

test("Attendance summary aggregates across courses and counts the ones below threshold", () => {
  const summary = summariseAttendance([
    { classesHeld: 40, classesAttended: 25, pct: 62.5, thresholdPct: 75 },
    { classesHeld: 40, classesAttended: 38, pct: 95, thresholdPct: 75 },
  ]);
  assert.equal(summary.totalHeld, 80);
  assert.equal(summary.totalAttended, 63);
  assert.equal(summary.overallPct, 78.75);
  assert.equal(summary.coursesBelowThreshold, 1);
});

test("H-37 a percentage-only sheet does not invent a class count", () => {
  // The sheet carried "Attendance %" and nothing else: 62% is below 75, but with
  // no held/attended the maths answered "0 classes needed", which reads as fine.
  const shortNoCounts = computeShortage(null, null, 62, 75);
  assert.equal(shortNoCounts.isShort, true);
  assert.equal(shortNoCounts.classesNeeded, null, "a count that was never in the sheet is not zero");
  assert.equal(shortNoCounts.classesCanMiss, 0);

  // Same for a safe student: "you can miss 0 more" was equally invented.
  const safeNoCounts = computeShortage(null, null, 95, 75);
  assert.equal(safeNoCounts.isShort, false);
  assert.equal(safeNoCounts.classesCanMiss, null);

  // One count without the other is just as unusable.
  const heldOnly = computeShortage(40, null, 62, 75);
  assert.equal(heldOnly.classesNeeded, null);

  // With both counts the numbers are still exact.
  assert.equal(computeShortage(40, 25, 62.5, 75).classesNeeded, 20);
  assert.equal(computeShortage(50, 39, 78, 75).classesCanMiss, 2);

  // Nothing known at all: not short, and no number claimed either way.
  const blank = computeShortage(null, null, null, 75);
  assert.equal(blank.classesNeeded, null);
  assert.equal(blank.classesCanMiss, null);
});
