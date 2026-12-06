/**
 * Per-assessment item analysis for the faculty analytics screen.
 *
 * A mark cell is one of four things: a score (present), an absence, an
 * exemption, or nothing yet. The screen used to compute its own numbers and
 * quietly disagreed with itself about the absences: `graded` counted them, but
 * the pass rate was worked out over the submitted scores only, so every absent
 * student vanished from the denominator. A class where 30 of 60 students were
 * absent on a quiz reported a 100% pass rate for the 30 who sat it, and the
 * faculty member reading it had no reason to look again.
 *
 * The rule here: an absence is a zero, not an unknown. It is graded (it keeps
 * its place in `graded`), it counts against the pass rate, and it stays out of
 * the distribution statistics, which describe the marks that were actually
 * submitted. An exemption is neither — it is not graded, not counted, and not
 * in any denominator.
 */

/** Sai University pass mark, as a percentage. */
export const PASS_MARK_PCT = 40;

export interface AssessmentCell {
  score: number | null;
  attendanceStatus: string;
}

export interface ItemAnalysis {
  /** Present + absent cells: everyone who was graded on this assessment. */
  graded: number;
  /** Roster students with no mark row at all (never negative). */
  notGraded: number;
  absent: number;
  exempt: number;
  /** Mean/median/highest/lowest of the submitted scores, or null if none. */
  meanPct: number | null;
  medianPct: number | null;
  highestPct: number | null;
  lowestPct: number | null;
  /** Share of graded students at or above the pass mark; an absence scores 0. */
  passRatePct: number | null;
  buckets: Array<{ label: string; count: number }>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeItemAnalysis(
  cells: AssessmentCell[],
  maxMarks: number,
  rosterSize: number
): ItemAnalysis {
  const max = maxMarks > 0 ? maxMarks : 100;

  const pcts = cells
    .filter((m) => m.attendanceStatus === "present" && typeof m.score === "number")
    .map((m) => ((m.score as number) / max) * 100);
  const absent = cells.filter((m) => m.attendanceStatus === "absent").length;
  const exempt = cells.filter((m) => m.attendanceStatus === "exempt").length;
  const graded = pcts.length + absent;

  const buckets = Array.from({ length: 10 }, (_, i) => ({
    label: `${i * 10}-${i === 9 ? 100 : i * 10 + 9}`,
    count: 0,
  }));
  for (const pct of pcts) {
    const idx = Math.min(9, Math.max(0, Math.floor(pct / 10)));
    buckets[idx].count++;
  }

  // Absences join the pass-rate denominator as zeros. Only present + absent are
  // graded, so an exempt or pending cell is in neither the numerator nor the
  // denominator.
  const gradedPcts = [...pcts, ...Array<number>(absent).fill(0)];
  const passed = gradedPcts.filter((p) => p >= PASS_MARK_PCT).length;

  return {
    graded,
    // Marks can exist for a student the roster does not list (a mark left behind
    // by a roster edit), which used to render as "not graded: -2".
    notGraded: Math.max(0, rosterSize - graded),
    absent,
    exempt,
    meanPct: pcts.length ? round1(pcts.reduce((s, n) => s + n, 0) / pcts.length) : null,
    medianPct: pcts.length ? round1(median(pcts) as number) : null,
    highestPct: pcts.length ? round1(Math.max(...pcts)) : null,
    lowestPct: pcts.length ? round1(Math.min(...pcts)) : null,
    passRatePct: gradedPcts.length ? round1((passed / gradedPcts.length) * 100) : null,
    buckets,
  };
}
