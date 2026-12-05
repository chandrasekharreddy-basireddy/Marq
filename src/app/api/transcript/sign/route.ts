import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, verifyCsrfOrigin } from "@/lib/auth/session";
import { signTranscriptPayload } from "@/lib/auth/transcriptToken";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { buildStudentResults } from "@/lib/academics/results";
import { loadStudentCourses } from "@/lib/academics/studentData";
import { DEMO_MARKS, DEMO_USERS } from "@/lib/demo/mockData";

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  if (isDemoMode()) {
    const pub = DEMO_MARKS.filter((m) => m.status === "published" && m.score !== null);
    const avg =
      Math.round(
        (pub.reduce((s, m) => s + ((m.score ?? 0) / m.maxMarks) * 100, 0) / (pub.length || 1)) * 10
      ) / 10;
    const token = signTranscriptPayload({
      prn: DEMO_USERS.student.prn,
      studentName: DEMO_USERS.student.fullName,
      schoolCode: DEMO_USERS.student.schoolCode,
      semester: "Fall 2026",
      publishedCount: pub.length,
      cgpa: null,
      meanAssessmentPct: avg,
      issuedAt: new Date().toISOString(),
    });
    return NextResponse.json(
      { ok: true, token, verifyPath: `/verify?token=${encodeURIComponent(token)}` },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const user = await getSessionUser();
  if (!user || user.role !== "student") {
    return NextResponse.json({ error: "Student authentication required." }, { status: 403 });
  }

  // SECURITY FIX (Multi-Agent Audit Critical #1): Compute metrics strictly from Supabase DB
  const supabase = getSupabaseAdmin();
  let { data: student } = await supabase
    .from("students")
    .select("id, prn, full_name, school_code")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!student) {
    const byEmail = await supabase
      .from("students")
      .select("id, prn, full_name, school_code")
      .eq("email", user.email)
      .maybeSingle();
    student = byEmail.data;
  }

  if (!student) {
    return NextResponse.json({ error: "Student profile not linked." }, { status: 404 });
  }

  const { data: markRows, error } = await supabase
    .from("marks")
    .select("score, attendance_status, assessments!inner(max_marks, status)")
    .eq("student_id", student.id)
    .eq("assessments.status", "published");

  if (error) {
    return NextResponse.json({ error: "Could not compute verified transcript." }, { status: 500 });
  }

  const scored = (markRows ?? []).filter(
    (r) => r.attendance_status === "present" && typeof r.score === "number"
  );
  const avg =
    scored.length > 0
      ? Math.round(
          (scored.reduce((sum, r) => {
            const max = Number((r.assessments as unknown as { max_marks: number }).max_marks) || 1;
            return sum + (Number(r.score) / max) * 100;
          }, 0) /
            scored.length) *
            10
        ) / 10
      : 0;

  // The term the token names has to be the student's own, newest first — the
  // same ordering the results screen and the PDF use.
  const results = buildStudentResults(await loadStudentCourses(supabase, student.id));
  const latestSemester = results.semesters[0]?.semester;
  if (!latestSemester) {
    return NextResponse.json({ error: "No published results yet." }, { status: 409 });
  }

  const token = signTranscriptPayload({
    prn: student.prn || user.email,
    studentName: student.full_name,
    schoolCode: student.school_code || user.schoolCode || "SaiU",
    // The term and the CGPA come from the student's own published results. A
    // hardcoded "Fall 2026" stamped every transcript with a term the student
    // may never have taken, and a null cgpa left /verify with nothing to show.
    semester: latestSemester,
    publishedCount: scored.length,
    cgpa: results.cgpa === null ? null : Math.round(results.cgpa * 100) / 100,
    meanAssessmentPct: avg,
    issuedAt: new Date().toISOString(),
  });

  return NextResponse.json(
    { ok: true, token, verifyPath: `/verify?token=${encodeURIComponent(token)}` },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
