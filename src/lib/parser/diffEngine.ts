import type { AttendanceStatus, ParsedStudentRow } from "@/lib/parser/sheetParser";

export type CellDiffKind = "new" | "changed" | "unchanged";

export interface ExistingMarkSnapshot {
  identityKey: string; // PRN or email uppercase
  assessmentTitle: string;
  score: number | null;
  attendanceStatus: AttendanceStatus;
}

export interface CellDiffItem {
  identityKey: string;
  studentName: string;
  assessmentTitle: string;
  kind: CellDiffKind;
  previousScore: number | null;
  previousStatus: AttendanceStatus | null;
  nextScore: number | null;
  nextStatus: AttendanceStatus;
}

export interface MarksheetDiffSummary {
  newCells: number;
  changedCells: number;
  unchangedCells: number;
  changes: CellDiffItem[];
}

export function computeMarksheetDiff(
  parsedRows: ParsedStudentRow[],
  existing: ExistingMarkSnapshot[]
): MarksheetDiffSummary {
  const map = new Map<string, ExistingMarkSnapshot>();
  for (const e of existing) {
    map.set(`${e.identityKey.toUpperCase()}::${e.assessmentTitle.toLowerCase()}`, e);
  }

  let newCells = 0;
  let changedCells = 0;
  let unchangedCells = 0;
  const changes: CellDiffItem[] = [];

  for (const row of parsedRows) {
    const idKey = (row.prn || row.provisionalNo || row.applicationNo || row.email || "").toUpperCase();
    if (!idKey) continue;

    for (const cell of row.scores) {
      const lookupKey = `${idKey}::${cell.assessmentTitle.toLowerCase()}`;
      const prev = map.get(lookupKey);

      if (!prev) {
        newCells++;
        changes.push({
          identityKey: idKey,
          studentName: row.fullName || idKey,
          assessmentTitle: cell.assessmentTitle,
          kind: "new",
          previousScore: null,
          previousStatus: null,
          nextScore: cell.score,
          nextStatus: cell.attendanceStatus,
        });
      } else if (prev.score !== cell.score || prev.attendanceStatus !== cell.attendanceStatus) {
        changedCells++;
        changes.push({
          identityKey: idKey,
          studentName: row.fullName || idKey,
          assessmentTitle: cell.assessmentTitle,
          kind: "changed",
          previousScore: prev.score,
          previousStatus: prev.attendanceStatus,
          nextScore: cell.score,
          nextStatus: cell.attendanceStatus,
        });
      } else {
        unchangedCells++;
      }
    }
  }

  return { newCells, changedCells, unchangedCells, changes };
}
