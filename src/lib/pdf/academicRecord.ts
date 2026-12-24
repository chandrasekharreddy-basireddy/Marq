import PDFDocument from "pdfkit";

/**
 * Transcript and grade-card renderer.
 *
 * pdfkit's built-in Helvetica is used so nothing has to be fetched at runtime;
 * that also means the text is kept ASCII (no rupee sign, no em dashes).
 */

export interface PdfCourseRow {
  code: string;
  title: string;
  credits: number;
  grade: string;
  points: number | null;
  pct: number | null;
  status: "complete" | "in-progress";
}

export interface PdfSemesterBlock {
  semester: string;
  sgpa: number | null;
  isProvisional?: boolean;
  creditsEarned: number;
  courses: PdfCourseRow[];
}

export interface AcademicRecordInput {
  student: { name: string; prn: string; school: string; email: string };
  semesters: PdfSemesterBlock[];
  cgpa: number | null;
  totalCreditsEarned: number;
  targetCredits: number;
  verifyUrl: string;
  issuedAt: string;
  /** "transcript" prints every semester; "gradecard" prints one. */
  kind: "transcript" | "gradecard";
  semester?: string;
}

const NAVY = "#0A1930";
const INK = "#172235";
const MUTED = "#475569";
const LINE = "#DFE5ED";
const ACCENT = "#102747";

function fmt(n: number | null, digits = 2): string {
  if (n === null || !Number.isFinite(n)) return "-";
  return n.toFixed(digits);
}

export async function renderAcademicRecord(input: AcademicRecordInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: "Marq Academic Record", Author: "Marq - Sai University Chennai" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  // A font/layout error rejects nowhere by default and the route just times out.
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", (err: Error) => reject(err));
  });

  const left = 48;
  const right = 595.28 - 48;
  const width = right - left;
  const isGradeCard = input.kind === "gradecard";

  // Header band
  doc.rect(left, 40, width, 56).fill(NAVY);
  doc.fillColor("#F5F7FA").font("Helvetica-Bold").fontSize(15).text("SAI UNIVERSITY, CHENNAI", left + 16, 54);
  doc.font("Helvetica").fontSize(9).text(
    isGradeCard ? "Semester Grade Card" : "Consolidated Academic Transcript",
    left + 16,
    74
  );
  doc.fontSize(8).text("Issued by Marq", right - 130, 58, { width: 114, align: "right" });

  // Student block
  let y = 116;
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(14).text(input.student.name, left, y);
  y += 20;
  doc.font("Helvetica").fontSize(9).fillColor(MUTED);
  doc.text(`PRN: ${input.student.prn}`, left, y);
  doc.text(`School: ${input.student.school}`, left + 200, y);
  y += 14;
  doc.text(`Email: ${input.student.email}`, left, y);
  doc.text(`Issued: ${input.issuedAt}`, left + 200, y);

  y += 26;
  doc.moveTo(left, y).lineTo(right, y).strokeColor(LINE).stroke();
  y += 12;

  const blocks = isGradeCard && input.semester
    ? input.semesters.filter((s) => s.semester === input.semester)
    : input.semesters;

  const colX = { code: left, title: left + 62, credits: left + 300, grade: left + 360, points: left + 410, pct: left + 455 };

  for (const block of blocks) {
    if (y > 700) {
      doc.addPage();
      y = 56;
    }

    doc.fillColor(ACCENT).font("Helvetica-Bold").fontSize(10).text(block.semester.toUpperCase(), left, y);
    const sgpaLabel = block.isProvisional ? "Provisional SGPA" : "SGPA";
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(
      `${sgpaLabel} ${fmt(block.sgpa)}   |   Credits earned ${fmt(block.creditsEarned, 1)}`,
      left + 210,
      y + 1
    );
    y += 16;

    doc.font("Helvetica-Bold").fontSize(7).fillColor(MUTED);
    doc.text("CODE", colX.code, y);
    doc.text("COURSE", colX.title, y);
    doc.text("CREDITS", colX.credits, y, { width: 50, align: "right" });
    doc.text("GRADE", colX.grade, y, { width: 40, align: "right" });
    doc.text("POINTS", colX.points, y, { width: 40, align: "right" });
    doc.text("PERCENT", colX.pct, y, { width: 50, align: "right" });
    y += 11;
    doc.moveTo(left, y).lineTo(right, y).strokeColor(LINE).stroke();
    y += 6;

    doc.font("Helvetica").fontSize(8.5).fillColor(INK);
    for (const course of block.courses) {
      if (y > 750) {
        doc.addPage();
        y = 56;
      }
      doc.font("Helvetica").fillColor(INK).text(course.code, colX.code, y, { width: 60 });
      doc.text(course.title.slice(0, 62), colX.title, y, { width: 232 });
      doc.text(fmt(course.credits, 1), colX.credits, y, { width: 50, align: "right" });
      doc.text(course.status === "in-progress" ? "IP" : course.grade, colX.grade, y, { width: 40, align: "right" });
      doc.text(course.points === null ? "-" : fmt(course.points, 0), colX.points, y, { width: 40, align: "right" });
      doc.text(course.pct === null ? "-" : `${fmt(course.pct, 1)}%`, colX.pct, y, { width: 50, align: "right" });
      y += 14;
    }

    y += 4;
    doc.moveTo(left, y).lineTo(right, y).strokeColor(LINE).stroke();
    y += 14;
  }

  // Summary
  if (y > 650) {
    doc.addPage();
    y = 56;
  }
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(11).text("Summary", left, y);
  y += 16;
  doc.font("Helvetica").fontSize(9).fillColor(INK);
  if (!isGradeCard) {
    doc.text(`Cumulative GPA (CGPA): ${fmt(input.cgpa)}`, left, y);
    y += 13;
  }
  doc.text(`Credits earned: ${fmt(input.totalCreditsEarned, 1)} of ${fmt(input.targetCredits, 0)} required`, left, y);
  y += 13;
  doc.fillColor(MUTED).fontSize(8).text(
    "IP = in progress (not yet counted towards SGPA/CGPA). Grades follow the Sai University 10-point scale: O=10, A+=9, A=8, B+=7, B=6, C=5, P=4, F=0.",
    left,
    y,
    { width }
  );

  // Verification footer with room for wrapped signed URLs above the A4 margin.
  if (y > 660) {
    doc.addPage();
    y = 56;
  }
  const footerY = 710;
  doc.moveTo(left, footerY - 10).lineTo(right, footerY - 10).strokeColor(LINE).stroke();
  doc.fillColor(MUTED).font("Helvetica").fontSize(7.5).text(
    "Digitally signed. Verify this document at the URL below; any alteration breaks the signature.",
    left,
    footerY - 4,
    { width }
  );
  doc.fillColor(ACCENT).fontSize(6.5).text(input.verifyUrl, left, footerY + 8, { width, lineGap: 1.5 });

  doc.end();
  return finished;
}
