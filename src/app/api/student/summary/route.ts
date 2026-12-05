import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { buildStudentResults } from "@/lib/academics/results";
import { loadStudentCourses, resolveStudent } from "@/lib/academics/studentData";

/** GET /api/student/summary — real SGPA, CGPA, degree audit and grade targets. */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["student"]);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();
  const student = await resolveStudent(supabase, guard.id, guard.email);
  if (!student) return jsonError("No student profile is linked to this account.", 404);

  const courses = await loadStudentCourses(supabase, student.id);
  const results = buildStudentResults(courses);

  return NextResponse.json(
    {
      student,
      semesters: results.semesters,
      cgpa: results.cgpa,
      degreeAudit: results.degreeAudit,
      hasData: courses.length > 0,
    },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
