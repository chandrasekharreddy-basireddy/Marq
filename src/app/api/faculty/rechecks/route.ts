import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { offeringIdsForSchool, offeringIdsForUser } from "@/lib/auth/offeringAccess";

/**
 * GET /api/faculty/rechecks
 *
 * Open recheck tickets across every offering the signed-in instructor teaches.
 * The queue used to render demo tickets in production.
 */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["faculty", "ta", "admin", "exam_cell", "dean"]);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();

  let offeringIds: string[] | null = null;
  if (guard.role === "dean") {
    // A Dean sees their own school's queue. `offeringIdsForUser` returns null
    // for every oversight role, so the old branch asked it for a Dean, got null
    // and answered "no tickets" — a Dean's recheck queue was always empty.
    if (!guard.schoolCode) {
      return NextResponse.json({ tickets: [] }, { headers: { "Cache-Control": "no-store, private" } });
    }
    offeringIds = await offeringIdsForSchool(guard.schoolCode);
    if (offeringIds.length === 0) {
      return NextResponse.json({ tickets: [] }, { headers: { "Cache-Control": "no-store, private" } });
    }
  } else if (guard.role === "faculty" || guard.role === "ta") {
    offeringIds = await offeringIdsForUser(guard.id, guard.role);
    if (!offeringIds || offeringIds.length === 0) {
      return NextResponse.json({ tickets: [] }, { headers: { "Cache-Control": "no-store, private" } });
    }
  }

  const selectCols =
    "id, reason, status, created_at, faculty_response, marks!inner(id, score, student_id, assessments!inner(id, title, offering_id, course_offerings!inner(id, section_label, courses!inner(code, title))), students!inner(full_name, prn))" as const;

  const querySlice = (slice: string[]) =>
    supabase
      .from("recheck_tickets")
      .select(selectCols)
      .in("status", ["open", "under_review"])
      .in("marks.assessments.offering_id", slice)
      .order("created_at", { ascending: true })
      .limit(100);

  let data: NonNullable<Awaited<ReturnType<typeof querySlice>>["data"]> = [];
  if (offeringIds) {
    for (let i = 0; i < offeringIds.length; i += 100) {
      const { data: batch, error } = await querySlice(offeringIds.slice(i, i + 100));
      if (error) return jsonError("Could not load recheck tickets.", 500);
      data.push(...(batch ?? []));
    }
    data = data
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(0, 100);
  } else {
    const { data: allRows, error } = await supabase
      .from("recheck_tickets")
      .select(selectCols)
      .in("status", ["open", "under_review"])
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) return jsonError("Could not load recheck tickets.", 500);
    data = allRows ?? [];
  }

  const tickets = data.map((row) => ({
    id: row.id,
    markId: row.marks.id,
    courseCode: row.marks.assessments.course_offerings.courses.code,
    courseTitle: row.marks.assessments.course_offerings.courses.title,
    assessmentTitle: row.marks.assessments.title,
    studentName: row.marks.students.full_name,
    prn: row.marks.students.prn ?? "",
    reason: row.reason,
    status: row.status,
    facultyResponse: row.faculty_response,
    createdAt: row.created_at,
    currentScore: row.marks.score,
  }));

  return NextResponse.json({ tickets }, { headers: { "Cache-Control": "no-store, private" } });
}
