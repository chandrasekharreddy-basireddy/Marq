import * as XLSX from "@e965/xlsx";

export type MarksheetArchetype =
  | "DAA_LAB"
  | "ENDSEM_LAB"
  | "ETA_MIDTERM"
  | "FDE_MASTER"
  | "WEBDEV_CONTINUOUS"
  | "GENERIC_ASSESSMENT";

export type AttendanceStatus = "present" | "absent" | "exempt" | "pending";

export interface ParsedScoreCell {
  assessmentTitle: string;
  maxMarks: number;
  score: number | null;
  attendanceStatus: AttendanceStatus;
  rawValue: string;
  warning?: string;
}

export interface ParsedStudentRow {
  rowNumber: number;
  prn: string | null;
  provisionalNo: string | null;
  applicationNo: string | null;
  email: string | null;
  fullName: string | null;
  section: string | null;
  scores: ParsedScoreCell[];
}

export interface ParseMarksheetResult {
  archetype: MarksheetArchetype;
  headerRowIndex: number;
  assessmentColumns: Array<{ title: string; maxMarks: number }>;
  rows: ParsedStudentRow[];
  warnings: string[];
  stats: {
    totalRows: number;
    missingEmailRows: number;
    absentCells: number;
    zeroScoreCells: number;
    decimalScoreCells: number;
    outOfRangeCells: number;
  };
}

const IDENTITY_ALIASES = {
  prn: ["prn", "permanent reg", "reg no", "registration no", "roll no", "roll number", "university id", "id"],
  provisional: ["provisional", "prov no", "prov id", "provisional no", "provisional id"],
  application: ["application", "app no", "application no", "app id", "appl no"],
  email: ["email", "e-mail", "mail", "saiu email", "student email"],
  name: ["name", "student name", "full name", "candidate"],
  section: ["section", "sec", "lab sec", "lab section", "batch", "group", "eta"],
};

const IGNORE_HEADERS = new Set([
  "s.no",
  "sno",
  "sl.no",
  "sl no",
  "sr no",
  "sr.no",
  "#",
  "remarks",
  "comment",
  "comments",
  "school",
  "program",
  "programme",
  "grade",
  "letter grade",
  "status",
  // Ordinal and summary columns: a "Rank" of 1 must not read as 1 out of 100.
  "rank",
  "ranking",
  "position",
  "serial",
  "serial no",
  "serial number",
  "total",
  "grand total",
  "total marks",
  "average",
  "mean",
]);

// Headers that describe a computed total rather than an assessment.
const IGNORE_PATTERNS = [
  /^internal marks?\b/,
  /^final marks?\b/,
  /^grand total\b/,
  /^overall\b/,
  /^result\b/,
];

// "S.No.", "Sr. No.", "Sl.No", "S No" and "S.No" are the same column.
const COMPACT_IGNORE = new Set([
  "sno", "srno", "slno", "serialno", "serialnumber", "sno.", "#",
  "rank", "ranking", "position", "total", "grandtotal",
  "internalmarks", "finalmarks", "average", "mean",
  "remarks", "comment", "comments", "status", "grade", "lettergrade",
]);

function isIgnoredHeader(n: string): boolean {
  if (IGNORE_HEADERS.has(n)) return true;
  if (COMPACT_IGNORE.has(n.replace(/[.\s_-]/g, ""))) return true;
  return IGNORE_PATTERNS.some((rx) => rx.test(n));
}

function norm(v: unknown): string {
  return String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

// Aliases short enough to appear inside unrelated words ("id" is inside
// "mid-term") must match the whole header, never a substring.
const EXACT_ONLY = new Set(["id", "prn"]);

/**
 * True when `alias` appears in `header` as a whole word, never as a fragment.
 *
 * A plain `includes()` let a column called "Second Quiz (10)" match the "sec"
 * alias and be read as a section, and "Assignment 2" match "app"; the marks in
 * those columns were then never read. "ETA Group" and "Lab Sec 8" still match
 * on their own words.
 */
function aliasHit(header: string, alias: string): boolean {
  let from = 0;
  for (;;) {
    const at = header.indexOf(alias, from);
    if (at === -1) return false;
    const before = at === 0 ? "" : header[at - 1];
    const after = header[at + alias.length] ?? "";
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
    from = at + 1;
  }
}

export function headerAliasMatch(header: string, aliases: string[]): boolean {
  const h = norm(header);
  return aliases.some((a) =>
    EXACT_ONLY.has(a) ? h === a || h.startsWith(`${a} `) || h.endsWith(` ${a}`) : aliasHit(h, a)
  );
}

function matchesAny(header: string, aliases: string[]): boolean {
  return headerAliasMatch(header, aliases);
}

function parseMaxMarksFromHeader(header: string): {
  cleanTitle: string;
  maxMarks: number;
  /** False when the header carried no (max) marker and 100 is only a guess. */
  explicit: boolean;
} {
  // Matches patterns like "Mid-Sem (30)", "Lab 1 / 10", "Quiz 2 [15]", "Total - 100"
  const outOf = header.match(/out\s*of\s*(\d+(?:\.\d+)?)/i);
  if (outOf) {
    const val = parseFloat(outOf[1]);
    if (Number.isFinite(val) && val > 0 && val <= 500) {
      const cleanTitle = header.replace(outOf[0], "").replace(/[\(\[]\s*marks?\s*[\)\]]/i, "").trim() || header.trim();
      return { cleanTitle, maxMarks: val, explicit: true };
    }
  }
  const m = header.match(/(?:[\(\[]\s*(\d+(?:\.\d+)?)\s*(?:marks|m|pts)?\s*[\)\]]|(?:\/|max\s*)\s*(\d+(?:\.\d+)?)\s*(?:marks|m|pts)?)$/i);
  if (m) {
    const val = parseFloat(m[1] || m[2]);
    if (Number.isFinite(val) && val > 0 && val <= 500) {
      const cleanTitle = header.replace(m[0], "").trim() || header.trim();
      return { cleanTitle, maxMarks: val, explicit: true };
    }
  }
  return { cleanTitle: header.trim(), maxMarks: 100, explicit: false };
}

export function parseScoreValue(
  raw: unknown,
  maxMarks: number
): { score: number | null; attendanceStatus: AttendanceStatus; warning?: string } {
  if (raw === null || raw === undefined) {
    return { score: null, attendanceStatus: "pending" };
  }
  const str = String(raw).trim();
  if (str === "" || str === "-" || str === "--" || str.toUpperCase() === "NA" || str.toUpperCase() === "N/A") {
    return { score: null, attendanceStatus: "pending" };
  }
  const upper = str.toUpperCase();
  if (upper === "A" || upper === "AB" || upper === "ABS" || upper === "ABSENT") {
    return { score: null, attendanceStatus: "absent" };
  }
  if (upper === "EX" || upper === "EXEMPT" || upper === "EXEMPTED") {
    return { score: null, attendanceStatus: "exempt" };
  }

  const num = Number(str);
  if (!Number.isFinite(num)) {
    return {
      score: null,
      attendanceStatus: "pending",
      warning: `Unrecognized score token "${str}" treated as pending.`,
    };
  }
  if (num < 0) {
    return {
      score: 0,
      attendanceStatus: "present",
      warning: `Negative score (${num}) clamped to 0.`,
    };
  }
  if (num > maxMarks) {
    return {
      score: num,
      attendanceStatus: "present",
      warning: `Score ${num} exceeds detected max (${maxMarks}). Verify max marks.`,
    };
  }
  return { score: Math.round(num * 100) / 100, attendanceStatus: "present" };
}

function detectArchetype(filename: string, headers: string[]): MarksheetArchetype {
  const joined = `${filename} ${headers.join(" ")}`.toLowerCase();
  if (joined.includes("daa") && joined.includes("lab")) return "DAA_LAB";
  if (joined.includes("end") && joined.includes("lab")) return "ENDSEM_LAB";
  if (joined.includes("eta")) return "ETA_MIDTERM";
  if (joined.includes("fde") || joined.includes("master")) return "FDE_MASTER";
  if (joined.includes("web") || joined.includes("continuous")) return "WEBDEV_CONTINUOUS";
  return "GENERIC_ASSESSMENT";
}

/**
 * Read the first sheet of an uploaded workbook as header-keyed rows.
 *
 * `POST /api/admin/roster-promote` used to call `XLSX.read` and
 * `sheet_to_json` straight, so a corrupt attachment threw out of the handler
 * (a 500 with no message) and a workbook with no sheets threw on
 * `sheet_to_json(undefined)`. The sibling roster route already turns parser
 * failures into a 400 with the reason; this keeps the two the same.
 */
export function readFirstSheetRows(
  buffer: ArrayBuffer | Buffer,
  what = "file"
): Array<Record<string, unknown>> {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  } catch {
    throw new Error(`Could not read the ${what}. Upload a valid CSV or Excel file.`);
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`The ${what} contains no sheets.`);
  }

  let rows: Array<Record<string, unknown>>;
  try {
    rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheetName], {
      defval: "",
    });
  } catch {
    throw new Error(`Could not read the ${what}. Upload a valid CSV or Excel file.`);
  }

  if (rows.length === 0) {
    throw new Error(`The ${what} has no data rows.`);
  }

  return rows;
}

export function parseMarksheetBuffer(
  buffer: ArrayBuffer | Buffer,
  filename: string,
  options: { allowZeroAssessments?: boolean } = {}
): ParseMarksheetResult {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error("Uploaded workbook contains no sheets.");
  }
  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });

  if (matrix.length === 0) {
    throw new Error("Uploaded marksheet is empty.");
  }

  // Tier 1: Auto-detect header row in first 12 rows (handles university title banners above table)
  let headerRowIndex = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(matrix.length, 12); i++) {
    const row = matrix[i] || [];
    let score = 0;
    for (const cell of row) {
      const text = norm(cell);
      if (!text) continue;
      if (
        matchesAny(text, IDENTITY_ALIASES.prn) ||
        matchesAny(text, IDENTITY_ALIASES.provisional) ||
        matchesAny(text, IDENTITY_ALIASES.application) ||
        matchesAny(text, IDENTITY_ALIASES.email) ||
        matchesAny(text, IDENTITY_ALIASES.name)
      ) {
        score += 3;
      } else if (/\d/.test(text) || text.includes("lab") || text.includes("quiz") || text.includes("mid") || text.includes("end") || text.includes("total")) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = i;
    }
  }

  const rawHeaders = (matrix[headerRowIndex] || []).map((c) => String(c ?? "").trim());
  const warnings: string[] = [];
  if (headerRowIndex > 0) {
    warnings.push(`Skipped ${headerRowIndex} banner/metadata row(s) above header row.`);
  }

  // Tier 2: Classify columns (3-stage student identity vs. assessment columns)
  let prnCol = -1;
  let provCol = -1;
  let appCol = -1;
  let emailCol = -1;
  let nameCol = -1;
  let sectionCol = -1;
  const assessmentCols: Array<{ index: number; title: string; maxMarks: number; explicit: boolean }> = [];

  rawHeaders.forEach((h, idx) => {
    const n = norm(h);
    if (!n || isIgnoredHeader(n)) return;
    // A header that states its own maximum is an assessment column, whatever
    // words it contains: "Group Project (20)" used to be swallowed by the
    // "group" section alias and "Application of Concepts (15)" by
    // "application", so those marks were never read.
    const statedMax = parseMaxMarksFromHeader(h).explicit;
    if (!statedMax && prnCol === -1 && matchesAny(n, IDENTITY_ALIASES.prn)) {
      prnCol = idx;
    } else if (!statedMax && provCol === -1 && matchesAny(n, IDENTITY_ALIASES.provisional)) {
      provCol = idx;
    } else if (!statedMax && appCol === -1 && matchesAny(n, IDENTITY_ALIASES.application)) {
      appCol = idx;
    } else if (!statedMax && emailCol === -1 && matchesAny(n, IDENTITY_ALIASES.email)) {
      emailCol = idx;
    } else if (!statedMax && nameCol === -1 && matchesAny(n, IDENTITY_ALIASES.name)) {
      nameCol = idx;
    } else if (!statedMax && sectionCol === -1 && matchesAny(n, IDENTITY_ALIASES.section)) {
      sectionCol = idx;
    } else {
      const { cleanTitle, maxMarks, explicit } = parseMaxMarksFromHeader(h);
      // Two columns called "Quiz" would collide on upsert and lose one of them.
      const taken = new Set(assessmentCols.map((c) => c.title.toLowerCase()));
      let title = cleanTitle;
      let n = 2;
      while (taken.has(title.toLowerCase())) title = `${cleanTitle} (${n++})`;
      assessmentCols.push({ index: idx, title, maxMarks, explicit });
    }
  });

  // A column with no "(max)" marker used to be assumed out of 100, so a quiz
  // marked out of 30 read as 24% and graded F. Infer from the highest score.
  const LADDER = [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100];
  for (const col of assessmentCols) {
    if (col.explicit) continue;
    let highest = 0;
    for (let r = headerRowIndex + 1; r < matrix.length; r++) {
      const cell = String((matrix[r] || [])[col.index] ?? "").trim().replace(/%$/, "");
      const value = Number(cell);
      if (cell !== "" && Number.isFinite(value) && value > highest) highest = value;
    }
    if (highest > 0 && highest <= 100) {
      const inferred = LADDER.find((step) => step >= highest) ?? 100;
      if (inferred !== col.maxMarks) {
        col.maxMarks = inferred;
        warnings.push(
          `${col.title}: no (max) marker in the header — assumed ${inferred} marks from the highest score (${highest}).`
        );
      }
    }
  }

  if (assessmentCols.length === 0 && !options.allowZeroAssessments) {
    throw new Error("Could not detect any assessment/marks columns in the uploaded sheet.");
  }

  const archetype = detectArchetype(filename, rawHeaders);
  const rows: ParsedStudentRow[] = [];
  let missingEmailRows = 0;
  let absentCells = 0;
  let zeroScoreCells = 0;
  let decimalScoreCells = 0;
  let outOfRangeCells = 0;

  // Tier 3–5: Parse rows forgivingly, preserving ABSENT vs 0 vs blank & decimals
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    let prn = prnCol >= 0 ? String(row[prnCol] ?? "").trim() || null : null;
    let provisionalNo = provCol >= 0 ? String(row[provCol] ?? "").trim() || null : null;
    // "PRN / Prov. No." is one column: a value with a slash or a "Prov" prefix is
    // a provisional number, not a PRN, and must be matched as one.
    if (prn && !provisionalNo && (/\//.test(prn) || /^prov/i.test(prn))) {
      provisionalNo = prn;
      prn = null;
    }
    const applicationNo = appCol >= 0 ? String(row[appCol] ?? "").trim() || null : null;
    const emailRaw = emailCol >= 0 ? String(row[emailCol] ?? "").trim().toLowerCase() || null : null;
    const fullName = nameCol >= 0 ? String(row[nameCol] ?? "").trim() || null : null;
    const section = sectionCol >= 0 ? String(row[sectionCol] ?? "").trim() || null : null;

    // Skip completely blank trailing rows or summary rows ("Average", "Mean")
    if (!prn && !provisionalNo && !applicationNo && !emailRaw && !fullName) continue;
    const lowerName = (fullName || "").toLowerCase();
    if (lowerName === "average" || lowerName === "mean" || lowerName === "class average" || lowerName === "total") {
      continue;
    }

    if (!emailRaw) missingEmailRows++;

    const scores: ParsedScoreCell[] = assessmentCols.map((col) => {
      const rawCell = row[col.index];
      const parsed = parseScoreValue(rawCell, col.maxMarks);
      if (parsed.attendanceStatus === "absent") absentCells++;
      if (parsed.attendanceStatus === "present" && parsed.score === 0) zeroScoreCells++;
      if (parsed.score !== null && !Number.isInteger(parsed.score)) decimalScoreCells++;
      if (parsed.warning && parsed.warning.includes("exceeds")) outOfRangeCells++;
      return {
        assessmentTitle: col.title,
        maxMarks: col.maxMarks,
        score: parsed.score,
        attendanceStatus: parsed.attendanceStatus,
        rawValue: String(rawCell ?? ""),
        warning: parsed.warning,
      };
    });

    rows.push({
      rowNumber: r + 1,
      prn,
      provisionalNo,
      applicationNo,
      email: emailRaw,
      fullName,
      section,
      scores,
    });
  }

  if (missingEmailRows > 0) {
    warnings.push(
      `${missingEmailRows} row(s) had missing emails — Marq will match them via 3-stage IDs (PRN → Provisional No. → Application No.).`
    );
  }
  if (outOfRangeCells > 0) {
    warnings.push(`${outOfRangeCells} score cell(s) exceeded column max marks — review highlighted rows before publishing.`);
  }

  return {
    archetype,
    headerRowIndex,
    assessmentColumns: assessmentCols.map(({ title, maxMarks }) => ({ title, maxMarks })),
    rows,
    warnings,
    stats: {
      totalRows: rows.length,
      missingEmailRows,
      absentCells,
      zeroScoreCells,
      decimalScoreCells,
      outOfRangeCells,
    },
  };
}
