import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "@e965/xlsx";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import {
  buildResultCourses,
  loadAssessments,
  loadMarks,
  loadOffering,
  loadRoster,
} from "@/lib/academics/offeringData";
import { computeCourseResult } from "@/lib/academics/results";

/** Prevents spreadsheet formula injection when a cell starts with = + - @ or tab. */
function sanitiseCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/faculty/offerings/[id]/export
 *
 * The consolidated marksheet: one row per student, one column per assessment,
 * plus the course percentage and letter grade. This is the sheet the exam cell
 * asks for, produced in one click instead of by hand in Excel.
 */
export async function GET(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["faculty", "ta", "admin", "exam_cell", "dean"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  const supabase = getSupabaseAdmin();

  const offering = await loadOffering(supabase, id);
  if (!offering) return jsonError("Offering not found.", 404);

  // A Dean is scoped to their own school, so the offering's school has to travel
  // with the check: without it every offering looked like the Dean's own.
  const access = await resolveOfferingAccess(
    guard.id,
    guard.role,
    {
      id: offering.id,
      faculty_user_id: offering.facultyUserId,
      school_code: offering.course.schoolCode,
    },
    guard.schoolCode
  );
  if (!access.allowed) return jsonError("You are not assigned to this course offering.", 403);

  const [roster, assessments] = await Promise.all([
    loadRoster(supabase, id),
    loadAssessments(supabase, id),
  ]);
  if (roster.length === 0) return jsonError("No enrolled students in this offering.", 409);

  const marks = await loadMarks(supabase, assessments.map((a) => a.id));
  const rows = buildResultCourses(offering, roster, assessments, marks, { publishedOnly: false });

  const header = [
    sanitiseCell(`${offering.course.code} - ${offering.course.title}`),
    sanitiseCell(`${offering.semester} | ${offering.sectionLabel} | ${roster.length} students`),
  ];
  const columns = [
    "PRN",
    "Name",
    "Email",
    "Section",
    ...assessments.map((a) => sanitiseCell(`${a.title} (${a.maxMarks})${a.status === "draft" ? " [draft]" : ""}`)),
    "Total %",
    "Grade",
    "Status",
  ];

  const body = rows.map(({ student, course }) => {
    const result = computeCourseResult(course);
    const cells = assessments.map((assessment) => {
      const mark = course.marks.find((m) => m.assessmentId === assessment.id);
      if (!mark || mark.attendanceStatus === "pending") return "";
      if (mark.attendanceStatus === "absent") return "AB";
      if (mark.attendanceStatus === "exempt") return "EX";
      if (mark.attendanceStatus === "withheld") {
        return mark.score !== null ? `${mark.score} [WH]` : "WH";
      }
      return mark.score ?? "";
    });
    return [
      sanitiseCell(student.prn ?? ""),
      sanitiseCell(student.fullName),
      sanitiseCell(student.email ?? ""),
      sanitiseCell(student.section ?? offering.sectionLabel),
      ...cells,
      result.pct ?? "",
      result.grade ?? "",
      result.isComplete ? "Complete" : "In progress",
    ];
  });

  const sheet = XLSX.utils.aoa_to_sheet([header, [], columns, ...body]);
  sheet["!cols"] = [
    { wch: 16 },
    { wch: 28 },
    { wch: 34 },
    { wch: 14 },
    ...assessments.map(() => ({ wch: 14 })),
    { wch: 10 },
    { wch: 8 },
    { wch: 12 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Consolidated");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const filename = `${offering.course.code}_${offering.sectionLabel}_${offering.semester}_marks.xlsx`
    .replace(/[^A-Za-z0-9._-]/g, "_");

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store, private",
    },
  });
}
