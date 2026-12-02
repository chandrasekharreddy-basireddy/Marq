export interface GradeCutoffs {
  O: number;
  "A+": number;
  A: number;
  "B+": number;
  B: number;
  C: number;
  P: number;
}

// Official Sai University Transcript Scale (O=10, A+=9, A=8, B+=7, B=6, C=5, P=4, F=0)
export const DEFAULT_CUTOFFS: GradeCutoffs = {
  O: 90,
  "A+": 80,
  A: 70,
  "B+": 60,
  B: 50,
  C: 45,
  P: 40,
};

export const OFFICIAL_GRADE_POINTS: Record<string, number> = {
  O: 10,
  "A+": 9,
  A: 8,
  "B+": 7,
  B: 6,
  C: 5,
  P: 4,
  F: 0,
};

export interface CurveDistributionResult {
  counts: Record<string, number>;
  classGpa: number;
  passRatePct: number;
  histogramBuckets: Array<{ label: string; count: number }>;
}

export function scoreToCurvedGrade(pct: number, cutoffs: GradeCutoffs): string {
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

export function evaluateGradeCurve(scoresPct: number[], cutoffs: GradeCutoffs): CurveDistributionResult {
  const counts: Record<string, number> = { O: 0, "A+": 0, A: 0, "B+": 0, B: 0, C: 0, P: 0, F: 0 };
  let totalPoints = 0;
  let passed = 0;

  const buckets = Array.from({ length: 10 }, (_, i) => ({
    label: `${i * 10}–${i === 9 ? 100 : i * 10 + 9}`,
    count: 0,
  }));

  const validScores = scoresPct.filter((n) => Number.isFinite(n));
  for (const raw of validScores) {
    const s = Math.max(0, Math.min(100, raw));
    const g = scoreToCurvedGrade(s, cutoffs);
    counts[g]++;
    totalPoints += OFFICIAL_GRADE_POINTS[g];
    if (g !== "F") passed++;
    const bIdx = Math.min(9, Math.floor(s / 10));
    buckets[bIdx].count++;
  }

  const n = validScores.length || 1;
  return {
    counts,
    classGpa: Math.round((totalPoints / n) * 100) / 100,
    passRatePct: Math.round((passed / n) * 1000) / 10,
    histogramBuckets: buckets,
  };
}
