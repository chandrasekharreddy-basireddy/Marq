export type CreditBucket = "core" | "lab" | "elective_eta" | "minor";

export interface CompletedSemester {
  semester: string;
  sgpa: number;
  creditsEarned: number;
  breakdown: Record<CreditBucket, number>;
}

export interface DegreeAuditSummary {
  cgpa: number;
  totalCreditsEarned: number;
  targetCredits: number;
  buckets: Array<{
    key: CreditBucket;
    label: string;
    earned: number;
    required: number;
    pct: number;
  }>;
}

const DEGREE_REQUIREMENTS: Record<CreditBucket, { label: string; required: number }> = {
  core: { label: "Major Core", required: 64 },
  lab: { label: "Laboratory & Studio", required: 16 },
  elective_eta: { label: "ETA & Liberal Electives", required: 24 },
  minor: { label: "Interdisciplinary Minor", required: 16 },
};

export function computeDegreeAudit(semesters: CompletedSemester[]): DegreeAuditSummary {
  let weightedSum = 0;
  let totalCredits = 0;
  const totals: Record<CreditBucket, number> = { core: 0, lab: 0, elective_eta: 0, minor: 0 };

  for (const sem of semesters) {
    weightedSum += sem.sgpa * sem.creditsEarned;
    totalCredits += sem.creditsEarned;
    totals.core += sem.breakdown.core;
    totals.lab += sem.breakdown.lab;
    totals.elective_eta += sem.breakdown.elective_eta;
    totals.minor += sem.breakdown.minor;
  }

  const cgpa = totalCredits > 0 ? Math.round((weightedSum / totalCredits) * 100) / 100 : 0;
  const targetCredits = Object.values(DEGREE_REQUIREMENTS).reduce((s, b) => s + b.required, 0);

  const buckets = (Object.keys(DEGREE_REQUIREMENTS) as CreditBucket[]).map((key) => {
    const req = DEGREE_REQUIREMENTS[key];
    return {
      key,
      label: req.label,
      earned: totals[key],
      required: req.required,
      pct: Math.min(100, Math.round((totals[key] / req.required) * 100)),
    };
  });

  return { cgpa, totalCreditsEarned: totalCredits, targetCredits, buckets };
}
