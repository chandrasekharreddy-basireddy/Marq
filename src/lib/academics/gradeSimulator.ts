export interface GradeBand {
  letter: string;
  minPct: number;
  points: number;
  description: string;
  countInGpa: boolean;
}

// Official Sai University, Chennai Transcript Grade Scale (Verified against 2026 Transcript)
export const SAIU_GRADE_SCALE: GradeBand[] = [
  { letter: "O",  minPct: 90, points: 10, description: "Outstanding",   countInGpa: true },
  { letter: "A+", minPct: 80, points: 9,  description: "Excellent",     countInGpa: true },
  { letter: "A",  minPct: 70, points: 8,  description: "Very Good",     countInGpa: true },
  { letter: "B+", minPct: 60, points: 7,  description: "Good",          countInGpa: true },
  { letter: "B",  minPct: 50, points: 6,  description: "Above Average", countInGpa: true },
  { letter: "C",  minPct: 45, points: 5,  description: "Average",       countInGpa: true },
  { letter: "P",  minPct: 40, points: 4,  description: "Pass",          countInGpa: true },
  { letter: "F",  minPct: 0,  points: 0,  description: "Fail",          countInGpa: true },
  { letter: "AB", minPct: 0,  points: 0,  description: "Absent",        countInGpa: true },
  { letter: "I",  minPct: 0,  points: 0,  description: "Incomplete",    countInGpa: false },
  { letter: "AU", minPct: 0,  points: 0,  description: "Audit",         countInGpa: false },
  { letter: "W",  minPct: 0,  points: 0,  description: "Withdrawn",     countInGpa: false },
];

export function percentageToGrade(pct: number): GradeBand {
  const clamped = Math.max(0, Math.min(100, pct));
  const graded = SAIU_GRADE_SCALE.filter((b) => b.countInGpa && b.letter !== "AB");
  for (const band of graded) {
    if (clamped >= band.minPct) return band;
  }
  return graded[graded.length - 1];
}

export interface CourseSimulationInput {
  courseCode: string;
  credits: number;
  earnedWeightPct: number;
  completedWeightPct: number;
  simulatedRemainingPct: number;
}

export interface CourseSimulationResult {
  courseCode: string;
  projectedTotalPct: number;
  grade: GradeBand;
  remainingWeightPct: number;
  neededForTarget: Record<string, number | null>;
}

export function simulateCourseGrade(input: CourseSimulationInput): CourseSimulationResult {
  const completed = Math.max(0, Math.min(100, input.completedWeightPct));
  const remaining = Math.max(0, 100 - completed);
  const simScore = Math.max(0, Math.min(100, input.simulatedRemainingPct));
  const projectedTotalPct =
    Math.round((input.earnedWeightPct + (simScore / 100) * remaining) * 10) / 10;

  const neededForTarget: Record<string, number | null> = {};
  for (const target of ["O", "A+", "A", "B+"]) {
    const band = SAIU_GRADE_SCALE.find((b) => b.letter === target)!;
    if (remaining <= 0) {
      neededForTarget[target] = input.earnedWeightPct >= band.minPct ? 0 : null;
    } else {
      const req = ((band.minPct - input.earnedWeightPct) / remaining) * 100;
      if (req <= 0) neededForTarget[target] = 0;
      else if (req > 100) neededForTarget[target] = null;
      else neededForTarget[target] = Math.round(req * 10) / 10;
    }
  }

  return {
    courseCode: input.courseCode,
    projectedTotalPct,
    grade: percentageToGrade(projectedTotalPct),
    remainingWeightPct: remaining,
    neededForTarget,
  };
}

export function computeSgpa(
  items: Array<{ credits: number; points: number; countInGpa?: boolean }>
): number {
  const active = items.filter((i) => i.countInGpa !== false && i.credits > 0);
  const totalCredits = active.reduce((s, i) => s + i.credits, 0);
  if (totalCredits <= 0) return 0;
  const weighted = active.reduce((s, i) => s + i.credits * i.points, 0);
  return Math.round((weighted / totalCredits) * 100) / 100;
}

export function gpaToPercentageEquivalent(gpa: number): number {
  return Math.round(gpa * 10 * 10) / 10;
}

export interface AnonymousClassStats {
  count: number;
  median: number;
  q1: number;
  q3: number;
  highest: number;
  studentPercentile: number | null;
}

export function computeAnonymousClassStats(
  scores: number[],
  studentScore: number | null
): AnonymousClassStats | null {
  const sorted = scores.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (sorted.length < 5) return null;

  const quantile = (q: number) => {
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sorted[base + 1] !== undefined) {
      return Math.round((sorted[base] + rest * (sorted[base + 1] - sorted[base])) * 100) / 100;
    }
    return sorted[base];
  };

  let studentPercentile: number | null = null;
  if (studentScore !== null && Number.isFinite(studentScore)) {
    const belowOrEqual = sorted.filter((s) => s <= studentScore).length;
    studentPercentile = Math.round((belowOrEqual / sorted.length) * 100);
  }

  return {
    count: sorted.length,
    median: quantile(0.5),
    q1: quantile(0.25),
    q3: quantile(0.75),
    highest: sorted[sorted.length - 1],
    studentPercentile,
  };
}
