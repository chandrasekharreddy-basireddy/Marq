/**
 * Attendance arithmetic.
 *
 * Faculty upload attendance sheets as-is; the columns are stored verbatim in
 * `attendance_snapshots.columns_json`. These helpers turn those labels into
 * numbers, then apply the university's shortage rule.
 */

export const DEFAULT_ATTENDANCE_THRESHOLD = 75;

/** Clamps any computed percentage into 0..100 (a negative used to wrap to 100). */
function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export interface AttendanceNumbers {
  classesHeld: number | null;
  classesAttended: number | null;
  pct: number | null;
}

export interface AttendanceShortage {
  isShort: boolean;
  /**
   * How many consecutive classes must be attended to reach the threshold, or
   * `null` when the sheet carried only a percentage and no class counts — the
   * recovery maths needs both numbers and must not invent a zero.
   */
  classesNeeded: number | null;
  /** How many more can be missed and still stay above it, `null` as above. */
  classesCanMiss: number | null;
}

function toNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).replace(/[%,]/g, "").trim();
  if (!text || text === "—" || text === "-" || text.toLowerCase() === "na") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function findColumn(values: Record<string, string>, patterns: RegExp[]): string | null {
  for (const [label, raw] of Object.entries(values)) {
    const text = label.toLowerCase();
    if (raw === undefined) continue;
    if (patterns.some((p) => p.test(text))) return label;
  }
  return null;
}

/**
 * Reads classes held / attended / percentage out of a parsed attendance row.
 * Order matters: "classes attended" must be tested before the generic
 * "attendance %" pattern, and "held" before "attended".
 */
export function parseAttendanceNumbers(values: Record<string, string>): AttendanceNumbers {
  const heldCol = findColumn(values, [/held/, /^total classes/, /sessions/, /^total$/]);
  const attendedCol = findColumn(values, [/attended/, /present/, /^att\b/]);
  const absentCol = findColumn(values, [/absent/]);
  const pctCol = findColumn(values, [/%/, /percent/, /^attendance$/]);

  let classesHeld = heldCol ? toNumber(values[heldCol]) : null;
  let classesAttended = attendedCol && attendedCol !== heldCol ? toNumber(values[attendedCol]) : null;
  let pct = pctCol && pctCol !== heldCol && pctCol !== attendedCol ? toNumber(values[pctCol]) : null;

  // "Days absent" + "Days present" is the common Indian format: derive the total.
  const classesAbsent = absentCol ? toNumber(values[absentCol]) : null;
  if (classesHeld === null && classesAttended !== null && classesAbsent !== null) {
    classesHeld = classesAttended + classesAbsent;
  }
  if (classesAttended === null && classesHeld !== null && classesAbsent !== null) {
    classesAttended = Math.max(0, classesHeld - classesAbsent);
  }

  if (classesHeld !== null && classesHeld <= 0) classesHeld = null;
  if (classesAttended !== null && (classesAttended < 0 || (classesHeld !== null && classesAttended > classesHeld))) {
    // Negative or over-counted values are data-entry errors: drop the count so
    // the percentage comes from the sheet instead of silently reading 100%.
    classesAttended = null;
  }

  if (pct === null && classesHeld !== null && classesAttended !== null) {
    pct = (classesAttended / classesHeld) * 100;
  }
  if (pct !== null) pct = Math.max(0, Math.min(100, Math.round(pct * 100) / 100));

  return { classesHeld, classesAttended, pct };
}

/**
 * Standard shortage maths.
 *   need (attended + x) / (held + x) >= threshold
 *   => x >= (threshold*held - attended) / (1 - threshold)
 *
 * Both formulas need the class counts. When the sheet carried only a
 * percentage — a common "Attendance %" column with no held/attended beside it —
 * the percentage still says whether the student is short, but the number of
 * classes that fixes it cannot be derived: `held` and `attended` are 0, so
 * `(0.75*0 - 0) / 0.25` answered "0 classes needed", which reads as "you are
 * already fine", and the safe branch answered "you can miss 0 more" for a
 * student at 95%. Those counts are reported as `null` instead.
 */
export function computeShortage(
  classesHeld: number | null,
  classesAttended: number | null,
  pct: number | null,
  threshold: number = DEFAULT_ATTENDANCE_THRESHOLD
): AttendanceShortage {
  const t = Math.max(1, Math.min(100, threshold)) / 100;
  const held = classesHeld ?? 0;
  const attended = classesAttended ?? 0;
  const countsKnown =
    typeof classesHeld === "number" && classesHeld > 0 && typeof classesAttended === "number";

  const current = pct ?? (countsKnown ? (attended / held) * 100 : null);
  if (current === null) return { isShort: false, classesNeeded: null, classesCanMiss: null };

  if (current + 0.0001 < threshold) {
    if (!countsKnown || t >= 1) return { isShort: true, classesNeeded: null, classesCanMiss: 0 };
    const needed = Math.ceil((t * held - attended) / (1 - t));
    return { isShort: true, classesNeeded: Math.max(0, needed), classesCanMiss: 0 };
  }

  // Safe for now: how many future classes can be skipped?
  if (!countsKnown || t >= 1) return { isShort: false, classesNeeded: 0, classesCanMiss: null };
  const canMiss = Math.floor((attended - t * held) / t);
  return { isShort: false, classesNeeded: 0, classesCanMiss: Math.max(0, canMiss) };
}

export interface AttendanceSummary {
  totalHeld: number;
  totalAttended: number;
  overallPct: number | null;
  coursesBelowThreshold: number;
  threshold: number;
}

export function summariseAttendance(
  rows: Array<{ classesHeld: number | null; classesAttended: number | null; pct: number | null; thresholdPct?: number | null }>
): AttendanceSummary {
  let held = 0;
  let attended = 0;
  let below = 0;
  // Each course carries its own threshold; the summary only names one when every
  // course agrees. The old loop wrote each row's threshold back into a shared
  // variable, so a course with no threshold of its own was compared against the
  // previous row's — and the summary reported whichever row came last.
  const thresholds = new Set<number>();

  for (const row of rows) {
    const rowThreshold =
      typeof row.thresholdPct === "number" && Number.isFinite(row.thresholdPct) && row.thresholdPct > 0
        ? Number(row.thresholdPct)
        : DEFAULT_ATTENDANCE_THRESHOLD;
    thresholds.add(rowThreshold);
    held += row.classesHeld ?? 0;
    attended += row.classesAttended ?? 0;
    const pct = row.pct ?? (row.classesHeld ? ((row.classesAttended ?? 0) / row.classesHeld) * 100 : null);
    if (pct !== null && pct < rowThreshold) below++;
  }

  return {
    totalHeld: held,
    totalAttended: attended,
    overallPct: held > 0 ? Math.round((attended / held) * 10000) / 100 : null,
    coursesBelowThreshold: below,
    threshold: thresholds.size === 1 ? Array.from(thresholds)[0] : DEFAULT_ATTENDANCE_THRESHOLD,
  };
}
