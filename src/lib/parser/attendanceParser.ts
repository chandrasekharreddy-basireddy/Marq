import * as XLSX from "@e965/xlsx";
import { headerAliasMatch } from "@/lib/parser/sheetParser";

export interface ParsedAttendanceRow {
  rowNumber: number;
  prn: string | null;
  provisionalNo: string | null;
  applicationNo: string | null;
  email: string | null;
  fullName: string | null;
  values: Record<string, string>;
}

export interface ParseAttendanceResult {
  kind: "attendance";
  filename: string;
  headerRowIndex: number;
  columns: string[];
  rows: ParsedAttendanceRow[];
}

// Distinct, non-overlapping header signals (never match generic data tokens "present"/"absent")
const ATTENDANCE_HEADER_SIGNALS = [
  "attendance",
  "classes held",
  "classes attended",
  "sessions held",
  "sessions attended",
  "total classes",
  "% attended",
];

const ID_HEADERS = {
  prn: ["prn", "roll no", "roll number", "reg no", "registration no", "id"],
  provisional: ["provisional", "prov no", "provisional no"],
  application: ["application", "app no", "application no"],
  email: ["email", "e-mail", "mail"],
  name: ["name", "student name", "full name"],
};

const SKIP_HEADERS = new Set(["s.no", "sno", "sl.no", "sl no", "sr no", "#"]);

function norm(v: unknown): string {
  return String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Same whole-word rule as the marksheet parser: a header that merely contains
// an alias ("Second Session Held", "Application of Statistics") is a value
// column, not the PRN or application-number column.
function matchAlias(h: string, list: string[]): boolean {
  return headerAliasMatch(h, list);
}

export function isAttendanceWorkbook(buffer: ArrayBuffer | Buffer, filename: string): boolean {
  if (/(^|[^a-z])(attendance|att)([^a-z]|$)/i.test(filename)) {
    return true;
  }
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: "buffer", sheetRows: 10 });
  } catch {
    return false;
  }
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return false;
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  for (const row of rows) {
    const cells = (row || []).map(norm);
    // Reject if row looks like a marksheet header with "(max)" columns
    if (cells.some((c) => /\(\d+\)/.test(c))) continue;
    let hits = 0;
    for (const sig of ATTENDANCE_HEADER_SIGNALS) {
      if (cells.some((c) => c.includes(sig))) hits++;
    }
    if (hits >= 2) return true;
  }
  return false;
}

export function parseAttendanceBuffer(buffer: ArrayBuffer | Buffer, filename: string): ParseAttendanceResult {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error("Uploaded attendance workbook is empty.");
  // raw: false preserves formatted Excel percentages (e.g. "89.3%") verbatim
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: false });
  if (matrix.length === 0) throw new Error("Uploaded attendance sheet has no rows.");

  let headerRowIndex = 0;
  let best = -1;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const row = matrix[i] || [];
    let score = 0;
    for (const c of row) {
      const t = norm(c);
      if (!t) continue;
      if (
        matchAlias(t, ID_HEADERS.prn) ||
        matchAlias(t, ID_HEADERS.provisional) ||
        matchAlias(t, ID_HEADERS.application) ||
        matchAlias(t, ID_HEADERS.name) ||
        matchAlias(t, ID_HEADERS.email)
      ) {
        score += 3;
      } else if (ATTENDANCE_HEADER_SIGNALS.some((s) => t.includes(s))) {
        score += 2;
      }
    }
    if (score > best) {
      best = score;
      headerRowIndex = i;
    }
  }

  const rawHeaders = (matrix[headerRowIndex] || []).map((c) => String(c ?? "").trim());
  let prnCol = -1;
  let provCol = -1;
  let appCol = -1;
  let emailCol = -1;
  let nameCol = -1;
  const valueCols: Array<{ index: number; label: string }> = [];
  const seenLabels = new Map<string, number>();

  rawHeaders.forEach((h, idx) => {
    const n = norm(h);
    if (!n || SKIP_HEADERS.has(n)) return;
    if (prnCol === -1 && matchAlias(n, ID_HEADERS.prn)) prnCol = idx;
    else if (provCol === -1 && matchAlias(n, ID_HEADERS.provisional)) provCol = idx;
    else if (appCol === -1 && matchAlias(n, ID_HEADERS.application)) appCol = idx;
    else if (emailCol === -1 && matchAlias(n, ID_HEADERS.email)) emailCol = idx;
    else if (nameCol === -1 && matchAlias(n, ID_HEADERS.name)) nameCol = idx;
    else {
      const count = (seenLabels.get(h) || 0) + 1;
      seenLabels.set(h, count);
      valueCols.push({ index: idx, label: count > 1 ? `${h} (${count})` : h });
    }
  });

  if (valueCols.length === 0) {
    throw new Error("Could not find any attendance columns in the uploaded file.");
  }

  const rows: ParsedAttendanceRow[] = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const prn = prnCol >= 0 ? String(row[prnCol] ?? "").trim() || null : null;
    const provisionalNo = provCol >= 0 ? String(row[provCol] ?? "").trim() || null : null;
    const applicationNo = appCol >= 0 ? String(row[appCol] ?? "").trim() || null : null;
    const email = emailCol >= 0 ? String(row[emailCol] ?? "").trim().toLowerCase() || null : null;
    const fullName = nameCol >= 0 ? String(row[nameCol] ?? "").trim() || null : null;
    if (!prn && !provisionalNo && !applicationNo && !email && !fullName) continue;
    const lowerName = (fullName || "").toLowerCase();
    if (lowerName === "average" || lowerName === "class average" || lowerName === "total") continue;

    const values: Record<string, string> = {};
    for (const col of valueCols) {
      const raw = row[col.index];
      values[col.label] = raw === null || raw === undefined || String(raw).trim() === "" ? "—" : String(raw).trim();
    }

    rows.push({ rowNumber: r + 1, prn, provisionalNo, applicationNo, email, fullName, values });
  }

  return {
    kind: "attendance",
    filename,
    headerRowIndex,
    columns: valueCols.map((c) => c.label),
    rows,
  };
}
