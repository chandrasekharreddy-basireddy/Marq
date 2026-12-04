import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { offeringIdsForUser } from "@/lib/auth/offeringAccess";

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
  if (guard.role === "dean" && !guard.schoolCode) {
    return NextResponse.json({ tickets: [] });
  }
  if (guard.role === "faculty" || guard.role === "ta" || guard.role === "dean") {
    offeringIds = await offeringIdsForUser(guard.id, guard.role as never);
    if (!offeringIds || offeringIds.length === 0) {
      return NextResponse.json({ tickets: [] });
    }
  }

  let query = supabase
    .from("recheck_tickets")
    .select(
      "id, reason, status, created_at, faculty_response, marks!inner(id, score, student_id, assessments!inner(id, title, offering_id, course_offerings!inner(id, section_label, courses!inner(code, title))), students!inner(full_name, prn))"
    )
    .in("status", ["open", "under_review"])
    .order("created_at", { ascending: true })
    .limit(100);

  if (offeringIds) {
    query = query.in("marks.assessments.offering_id", offeringIds);
  }

  const { data, error } = await query;
  if (error) return jsonError("Could not load recheck tickets.", 500);

  const tickets = (data ?? []).map((raw) => {
    const row = raw as unknown as {
      id: string;
      reason: string;
      status: string;
      created_at: string;
      faculty_response: string | null;
      marks: {
        id: string;
        score: number | null;
        assessments: {
          id: string;
          title: string;
          course_offerings: { id: string; section_label: string; courses: { code: string; title: string } };
        };
        students: { full_name: string; prn: string | null };
      };
    };
    return {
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
    };
  });

  return NextResponse.json({ tickets }, { headers: { "Cache-Control": "no-store, private" } });
}
