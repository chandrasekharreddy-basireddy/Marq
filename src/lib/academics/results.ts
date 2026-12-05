import { DEFAULT_CUTOFFS, GradeCutoffs, OFFICIAL_GRADE_POINTS } from "@/lib/academics/curveEngine";

/**
 * Results engine.
 *
 * Everything here is pure: give it the rows a student has published marks for
 * and it returns course results, semester SGPAs, a CGPA and a degree audit.
 * No demo numbers, no hardcoded semesters.
 */

export type AttendanceStatus = "present" | "absent" | "exempt" | "pending" | "withheld";
export type CourseType = "core" | "lab" | "elective_eta" | "open_elective";

export interface ResultMark {
  assessmentId: string;
  /** Group this assessment belongs to, when the course has a weighted plan. */
  groupId?: string | null;
  groupName?: string | null;
  /** The group's share of the course, entered once for the whole group. */
  groupWeightPct?: number | null;
  /** How many of the group's assessments count (best-of-N). */
  groupBestOf?: number | null;
  assessmentTitle: string;
  maxMarks: number;
  weightagePct: number;
  score: number | null;
  attendanceStatus: AttendanceStatus;
}

export interface ResultCourse {
  offeringId: string;
  courseCode: string;
  courseTitle: string;
  credits: number;
  courseType: CourseType;
  schoolCode: string;
  semester: string;
  sectionLabel: string;
  marks: ResultMark[];
  cutoffs?: GradeCutoffs;
}

export interface GradeTarget {
  letter: string;
  /** Average % needed on the work that is still ungraded. null = impossible. */
  neededPct: number | null;
}

export interface CourseResult {
  offeringId: string;
  courseCode: string;
  courseTitle: string;
  credits: number;
  courseType: CourseType;
  semester: string;
  sectionLabel: string;
  /** % earned across the whole course, treating ungraded work as zero. */
  pct: number | null;
  /** % earned on the work that has actually been graded. */
  completedPct: number | null;
  /** How much of the course the marks so far actually cover (15, 40, 100). */
  assessedWeightPct: number;
  grade: string | null;
  gradePoints: number | null;
  completedWeight: number;
  remainingWeight: number;
  isComplete: boolean;
  gradedAssessments: number;
  totalAssessments: number;
  targets: GradeTarget[];
  marks: ResultMark[];
}

const TARGET_GRADES = ["O", "A+", "A", "B+", "B", "C", "P"];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function gradeFor(pct: number, cutoffs: GradeCutoffs): string {
  if (!Number.isFinite(pct)) return "F";
  if (pct >= cutoffs.O) return "O";
  if (pct >= cutoffs["A+"]) return "A+";
  if (pct >= cutoffs.A) return "A";
  if (pct >= cutoffs["B+"]) return "B+";
  if (pct >= cutoffs.B) return "B";
  if (pct >= cutoffs.C) return "C";
  if (pct >= cutoffs.P) return "P";
  return "F";
}

/**
 * Weight of one assessment. A weightage of 0 means the faculty never set one,
 * so fall back to the raw maximum marks — this keeps the percentage meaningful
 * for sheets uploaded straight from Excel.
 */
function weightOf(mark: ResultMark, allZeroWeights: boolean): number {
  if (allZeroWeights) return mark.maxMarks > 0 ? mark.maxMarks : 1;
  // Some assessments carry a weight: a 0 on the others means "not weighted",
  // not "weight it by its maximum" — mixing the two distorted percentages.
  return mark.weightagePct > 0 ? mark.weightagePct : 0;
}

/**
 * Group-weighted result: each group's best N marks are averaged, and that single
 * number carries the group's percentage of the course. Groups total 100, so the
 * course percentage is out of 100 by construction.
 */
function computeGroupedResult(course: ResultCourse): {
  pct: number | null;
  assessedWeightPct: number;
  isComplete: boolean;
  hasWithheld: boolean;
} {
  const groups = new Map<string, ResultMark[]>();
  for (const mark of course.marks) {
    if (!mark.groupId) continue;
    const list = groups.get(mark.groupId) ?? [];
    list.push(mark);
    groups.set(mark.groupId, list);
  }
  if (groups.size === 0) return { pct: null, assessedWeightPct: 0, isComplete: false, hasWithheld: false };

  let weighted = 0;
  let totalWeight = 0;
  let complete = true;
  let hasWithheld = false;

  for (const [, marks] of groups) {
    const weight = marks[0].groupWeightPct ?? 0;
    if (weight <= 0) continue;
    totalWeight += weight;

    const graded = marks
      .filter((m) => m.attendanceStatus === "present" || m.attendanceStatus === "absent")
      .map((m) => ({
        pct: m.attendanceStatus === "absent" ? 0 : (Math.max(0, Math.min(m.score ?? 0, m.maxMarks)) / (m.maxMarks || 100)) * 100,
        mark: m,
      }));
    if (marks.some((m) => m.attendanceStatus === "withheld")) hasWithheld = true;

    const best = marks[0].groupBestOf && marks[0].groupBestOf > 0 ? marks[0].groupBestOf : marks.length;
    if (graded.length < Math.min(best, marks.length)) complete = false;

    // Best N of the group; an absent counts as 0 but still occupies a slot.
    const top = graded
      .sort((a, b) => b.pct - a.pct)
      .slice(0, best);
    if (top.length === 0) {
      complete = false;
      continue;
    }
    const groupPct = top.reduce((sum, g) => sum + g.pct, 0) / best;
    weighted += (groupPct * weight) / 100;
  }

  const pct = totalWeight > 0 ? round2((weighted / totalWeight) * 100) : null;
  return {
    pct,
    // How much of the course has been assessed so far: 15% after the quizzes,
    // 40% after the mid-term. The student dashboard shows this beside the score.
    assessedWeightPct: round2(totalWeight),
    isComplete: complete && !hasWithheld && totalWeight >= 99.99,
    hasWithheld,
  };
}

export function computeCourseResult(course: ResultCourse): CourseResult {
  const cutoffs = course.cutoffs ?? DEFAULT_CUTOFFS;

  // A course with a weighted plan is scored by group, not by raw maxima.
  const grouped = computeGroupedResult(course);
  if (grouped.pct !== null) {
    const grade = grouped.hasWithheld ? "I" : gradeFor(grouped.pct, cutoffs);
    // The cutoff map holds percentages (90 for O), not points (10 for O). Reading
    // points from it made every SGPA and CGPA 40-90 on a 10-point scale.
    const points = grade ? OFFICIAL_GRADE_POINTS[grade] : undefined;
    return {
      offeringId: course.offeringId,
      courseCode: course.courseCode,
      courseTitle: course.courseTitle,
      credits: course.credits,
      courseType: course.courseType,
      semester: course.semester,
      sectionLabel: course.sectionLabel,
      pct: grouped.pct,
      completedPct: grouped.pct,
      assessedWeightPct: grouped.assessedWeightPct,
      grade,
      gradePoints: grouped.isComplete && typeof points === "number" ? points : null,
      totalWeight: 100,
      completedWeight: grouped.isComplete ? 100 : 0,
      remainingWeight: grouped.isComplete ? 0 : 100,
      isComplete: grouped.isComplete,
      targets: TARGET_GRADES.map((letter) => ({ letter, neededPct: null })),
    } as unknown as CourseResult;
  }

  const allZeroWeights = course.marks.every((m) => !m.weightagePct || m.weightagePct <= 0);

  let totalWeight = 0;
  let completedWeight = 0;
  let earned = 0;
  let graded = 0;

  for (const mark of course.marks) {
    // EXEMPT work is not graded and must not count against the student.
    // A withheld result is still part of the course: it must keep its weight
    // (so the remaining assessments are not scaled to 100%) and it must stop the
    // course being called complete.
    if (mark.attendanceStatus === "exempt") continue;
    const weight = weightOf(mark, allZeroWeights);
    if (weight <= 0) continue;
    totalWeight += weight;

    const isGraded =
      mark.attendanceStatus === "absent" ||
      (mark.attendanceStatus === "present" && typeof mark.score === "number");
    // "withheld" is neither: it holds the weight open, so isComplete stays false.
    if (!isGraded) continue;

    graded++;
    completedWeight += weight;
    if (mark.attendanceStatus === "absent") continue; // scores 0

    const max = mark.maxMarks > 0 ? mark.maxMarks : 100;
    earned += weight * (Math.max(0, Math.min(mark.score as number, max)) / max);
  }

  const remainingWeight = Math.max(0, totalWeight - completedWeight);
  const pct = totalWeight > 0 ? round2((earned / totalWeight) * 100) : null;
  const completedPct = completedWeight > 0 ? round2((earned / completedWeight) * 100) : null;
  const hasWithheld = course.marks.some((m) => m.attendanceStatus === "withheld");
  const isComplete = !hasWithheld && totalWeight > 0 && remainingWeight <= 0.0001;

  // A withheld result is reported as "I" (incomplete), never as a computed grade.
  const grade = hasWithheld ? "I" : pct === null ? null : gradeFor(pct, cutoffs);

  const targets: GradeTarget[] = TARGET_GRADES.map((letter) => {
    const cutoff = (cutoffs as unknown as Record<string, number>)[letter];
    if (typeof cutoff !== "number") return { letter, neededPct: null };
    if (remainingWeight <= 0) {
      return { letter, neededPct: pct !== null && pct >= cutoff ? 0 : null };
    }
    const needed = ((cutoff / 100) * totalWeight - earned) / remainingWeight;
    const neededPct = needed <= 0 ? 0 : needed > 1 ? null : round2(needed * 100);
    return { letter, neededPct };
  });

  return {
    offeringId: course.offeringId,
    courseCode: course.courseCode,
    courseTitle: course.courseTitle,
    credits: course.credits,
    // Flat courses carry weight on the marks themselves; the share assessed is
    // the weight of the work that has been graded so far.
    assessedWeightPct: round2(totalWeight),
    courseType: course.courseType,
    semester: course.semester,
    sectionLabel: course.sectionLabel,
    pct,
    completedPct,
    grade,
    gradePoints: grade ? OFFICIAL_GRADE_POINTS[grade] ?? null : null,
    completedWeight: round2(completedWeight),
    remainingWeight: round2(remainingWeight),
    isComplete,
    gradedAssessments: graded,
    totalAssessments: course.marks.length,
    targets,
    marks: course.marks,
  };
}

export interface SemesterResult {
  semester: string;
  sgpa: number | null;
  provisionalSgpa: number | null;
  creditsEarned: number;
  creditsInProgress: number;
  completedCourses: number;
  courses: CourseResult[];
}

export function computeSemesterResults(courses: ResultCourse[]): SemesterResult[] {
  const bySemester = new Map<string, ResultCourse[]>();
  for (const c of courses) {
    const list = bySemester.get(c.semester) ?? [];
    list.push(c);
    bySemester.set(c.semester, list);
  }

  const out: SemesterResult[] = [];
  for (const [semester, list] of bySemester) {
    const results = list.map(computeCourseResult);
    const complete = results.filter((r) => r.isComplete && r.gradePoints !== null && r.credits > 0);
    const anyGraded = results.filter((r) => r.gradedAssessments > 0 && r.gradePoints !== null && r.credits > 0);

    const weighted = (rows: CourseResult[]) => {
      const credits = rows.reduce((s, r) => s + r.credits, 0);
      if (credits <= 0) return null;
      const points = rows.reduce((s, r) => s + (r.gradePoints as number) * r.credits, 0);
      return round2(points / credits);
    };

    out.push({
      semester,
      sgpa: weighted(complete),
      provisionalSgpa: weighted(anyGraded),
      // A fail earns no credits, whatever the grade point says.
      creditsEarned: round2(
        complete.filter((r) => r.gradePoints !== null && r.gradePoints > 0).reduce((s, r) => s + r.credits, 0)
      ),
      creditsInProgress: round2(
        results.filter((r) => !r.isComplete).reduce((s, r) => s + r.credits, 0)
      ),
      completedCourses: complete.length,
      courses: results.sort((a, b) => a.courseCode.localeCompare(b.courseCode)),
    });
  }

  // Newest semester first, using the trailing year as the sort key.
  return out.sort((a, b) => semesterOrder(b.semester) - semesterOrder(a.semester));
}

/** "Fall 2026" -> 2026.5, "Spring 2027" -> 2027.0 — good enough to order terms. */
function semesterOrder(name: string): number {
  const year = Number((name.match(/(\d{4})/) || [])[1] || 0);
  const term = /spring|winter|jan/i.test(name) ? 0 : /summer|may/i.test(name) ? 0.25 : 0.5;
  return year + term;
}

export interface DegreeAuditBucket {
  key: "core" | "lab" | "elective_eta" | "minor";
  label: string;
  earned: number;
  inProgress: number;
  required: number;
  pct: number;
}

export interface DegreeAudit {
  cgpa: number | null;
  totalCreditsEarned: number;
  totalCreditsInProgress: number;
  targetCredits: number;
  buckets: DegreeAuditBucket[];
}

export const DEGREE_REQUIREMENTS: Record<DegreeAuditBucket["key"], { label: string; required: number }> = {
  core: { label: "Major Core", required: 64 },
  lab: { label: "Laboratory & Studio", required: 16 },
  elective_eta: { label: "ETA & Liberal Electives", required: 24 },
  minor: { label: "Interdisciplinary Minor / Open Electives", required: 16 },
};

function bucketFor(courseType: CourseType): DegreeAuditBucket["key"] {
  if (courseType === "lab") return "lab";
  if (courseType === "elective_eta") return "elective_eta";
  if (courseType === "open_elective") return "minor";
  return "core";
}

/**
 * CGPA is credit-weighted across every course that has a complete grade.
 * A course still in progress is reported separately and never silently
 * counted as earned.
 */
export function computeDegreeAudit(courses: ResultCourse[]): DegreeAudit {
  const results = courses.map(computeCourseResult);

  const complete = results.filter((r) => r.isComplete && r.gradePoints !== null && r.credits > 0);
  const creditsForCgpa = complete.reduce((s, r) => s + r.credits, 0);
  const cgpa =
    creditsForCgpa > 0
      ? round2(
          complete.reduce((s, r) => s + (r.gradePoints as number) * r.credits, 0) / creditsForCgpa
        )
      : null;

  const buckets: DegreeAuditBucket[] = (Object.keys(DEGREE_REQUIREMENTS) as DegreeAuditBucket["key"][]).map(
    (key) => {
      const rows = results.filter((r) => bucketFor(r.courseType) === key);
      const earned = round2(
        rows
          .filter((r) => r.isComplete && r.gradePoints !== null && r.gradePoints > 0)
          .reduce((s, r) => s + r.credits, 0)
      );
      const inProgress = round2(rows.filter((r) => !r.isComplete).reduce((s, r) => s + r.credits, 0));
      const required = DEGREE_REQUIREMENTS[key].required;
      return {
        key,
        label: DEGREE_REQUIREMENTS[key].label,
        earned,
        inProgress,
        required,
        pct: Math.min(100, Math.round((earned / required) * 100)),
      };
    }
  );

  return {
    cgpa,
    // A failed course earns no credit, however complete it is.
    totalCreditsEarned: round2(
      complete.filter((r) => r.gradePoints !== null && r.gradePoints > 0).reduce((s, r) => s + r.credits, 0)
    ),
    totalCreditsInProgress: round2(results.filter((r) => !r.isComplete).reduce((s, r) => s + r.credits, 0)),
    targetCredits: Object.values(DEGREE_REQUIREMENTS).reduce((s, b) => s + b.required, 0),
    buckets,
  };
}

/** Flattened, semester-by-semester view used by the PDF and the results screen. */
export interface StudentResults {
  semesters: SemesterResult[];
  cgpa: number | null;
  degreeAudit: DegreeAudit;
}

export function buildStudentResults(courses: ResultCourse[]): StudentResults {
  return {
    semesters: computeSemesterResults(courses),
    cgpa: computeDegreeAudit(courses).cgpa,
    degreeAudit: computeDegreeAudit(courses),
  };
}
