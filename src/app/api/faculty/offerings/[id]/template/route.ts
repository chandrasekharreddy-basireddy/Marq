import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "@e965/xlsx";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { loadOffering, loadRoster } from "@/lib/academics/offeringData";

/** Prevents spreadsheet formula injection when a cell starts with = + - @ or tab. */
function sanitiseCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/faculty/offerings/[id]/template
 *
 * A blank marksheet pre-filled with the enrolled roster. Faculty add their own
 * assessment columns ("Quiz 1 (10)") and upload it back; because every PRN is
 * already correct, the upload cannot fail to match students.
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
    guard.role as never,
    {
      id: offering.id,
      faculty_user_id: offering.facultyUserId,
      school_code: offering.course.schoolCode,
    },
    guard.schoolCode
  );
  if (!access.allowed) return jsonError("You are not assigned to this course offering.", 403);

  const roster = await loadRoster(supabase, id);
  if (roster.length === 0) {
    return jsonError("This offering has no enrolled students yet. Import the roster first.", 409);
  }

  const header = [
    `${offering.course.code} - ${offering.course.title}`,
    `${offering.semester} | ${offering.sectionLabel}`,
  ];
  const columnHeader = ["PRN", "Name", "Email", "Section"];
  // A name beginning with "=" is a spreadsheet formula, not a name.
  const rows = roster.map((s) => [
    sanitiseCell(s.prn ?? ""),
    sanitiseCell(s.fullName),
    sanitiseCell(s.email ?? ""),
    sanitiseCell(s.section ?? offering.sectionLabel),
  ]);

  const sheet = XLSX.utils.aoa_to_sheet([header, [], columnHeader, ...rows]);
  sheet["!cols"] = [{ wch: 16 }, { wch: 28 }, { wch: 38 }, { wch: 14 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Marksheet");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const filename = `${offering.course.code}_${offering.sectionLabel}_${offering.semester}_template.xlsx`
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
