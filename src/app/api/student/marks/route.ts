import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_MARKS, DEMO_RECHECKS, DEMO_USERS } from "@/lib/demo/mockData";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json({
      student: DEMO_USERS.student,
      marks: DEMO_MARKS.filter((m) => m.status === "published"),
      rechecks: DEMO_RECHECKS,
    });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "student") {
    return NextResponse.json({ error: "Student access only." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  const cols =
    "id, full_name, email, school_code, batch_year, application_no, provisional_no, prn, theory_section, lab_section, eta_group";

  // Safe parameterized lookup (no .or() string interpolation)
  let { data: student } = await supabase
    .from("students")
    .select(cols)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!student) {
    const byEmail = await supabase
      .from("students")
      .select(cols)
      .eq("email", user.email)
      .maybeSingle();
    student = byEmail.data;
  }

  if (!student) {
    return NextResponse.json(
      { student: null, marks: [], rechecks: [] },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const { data: markRows, error } = await supabase
    .from("marks")
    .select(`
      id, score, attendance_status, remarks, updated_at,
      assessments!inner (
        id, title, component_type, max_marks, weightage_pct, status, published_at,
        course_offerings!inner (
          id, semester, section_label, section_kind,
          courses!inner ( code, title, school_code )
        )
      )
    `)
    .eq("student_id", student.id)
    .eq("assessments.status", "published");

  if (error) {
    return NextResponse.json({ error: "Could not load marks." }, { status: 500 });
  }

  const { data: rechecks } = await supabase
    .from("recheck_tickets")
    .select("id, mark_id, reason, status, faculty_response, created_at")
    .eq("student_id", student.id)
    .order("created_at", { ascending: false });

  return NextResponse.json(
    { student, marks: markRows ?? [], rechecks: rechecks ?? [] },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
