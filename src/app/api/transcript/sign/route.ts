import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, verifyCsrfOrigin } from "@/lib/auth/session";
import { signTranscriptPayload } from "@/lib/auth/transcriptToken";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { buildStudentResults } from "@/lib/academics/results";
import { loadStudentCourses, resolveStudent } from "@/lib/academics/studentData";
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
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "student") {
    return NextResponse.json({ error: "Student authentication required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  const student = await resolveStudent(supabase, user.id, user.email);
  if (!student) {
    return NextResponse.json({ error: "Student profile not linked." }, { status: 404 });
  }

  let courses;
  try {
    courses = await loadStudentCourses(supabase, student.id);
  } catch {
    return NextResponse.json({ error: "Could not compute verified transcript." }, { status: 500 });
  }

  // The term the token names has to be the student's own, newest first — the
  // same ordering the results screen and the PDF use.
  const results = buildStudentResults(courses);
  const latestSem = results.semesters[0];
  if (!latestSem) {
    return NextResponse.json({ error: "No published results yet." }, { status: 409 });
  }

  // Compute published assessment count and mean percentage strictly from the
  // latest semester's present, non-withheld marks so the count matches the term.
  const scoredInLatest = latestSem.courses
    .flatMap((c) => c.marks)
    .filter((m) => m.attendanceStatus === "present" && typeof m.score === "number" && m.maxMarks > 0);
  const avg =
    scoredInLatest.length > 0
      ? Math.round(
          (scoredInLatest.reduce((sum, m) => sum + ((m.score as number) / m.maxMarks) * 100, 0) /
            scoredInLatest.length) *
            10
        ) / 10
      : null;

  const token = signTranscriptPayload({
    prn: student.prn || user.email,
    studentName: student.fullName,
    schoolCode: student.schoolCode || user.schoolCode || "SaiU",
    semester: latestSem.semester,
    publishedCount: scoredInLatest.length,
    cgpa: results.cgpa === null ? null : Math.round(results.cgpa * 100) / 100,
    meanAssessmentPct: avg,
    issuedAt: new Date().toISOString(),
  });

  return NextResponse.json(
    { ok: true, token, verifyPath: `/verify?token=${encodeURIComponent(token)}` },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
