import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { buildStudentResults } from "@/lib/academics/results";
import { loadStudentCourses, resolveStudent } from "@/lib/academics/studentData";
import { signTranscriptPayload } from "@/lib/auth/transcriptToken";
import { renderAcademicRecord, PdfSemesterBlock } from "@/lib/pdf/academicRecord";

export const runtime = "nodejs";

/**
 * GET /api/student/transcript/pdf[?semester=Fall 2026]
 *
 * Without ?semester it prints the consolidated transcript; with it, that
 * semester's grade card. The footer carries a signed verification URL so the
 * document can be checked at /verify like any other Marq claim.
 */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["student"]);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();
  const student = await resolveStudent(supabase, guard.id, guard.email);
  if (!student) return jsonError("No student profile is linked to this account.", 404);

  let courses;
  try {
    courses = await loadStudentCourses(supabase, student.id);
  } catch {
    return jsonError("Could not load academic record.", 500);
  }
  if (courses.length === 0) return jsonError("No published results yet.", 409);

  const rawSemester = req.nextUrl.searchParams.get("semester");
  const semesterParam = rawSemester ? rawSemester.trim().slice(0, 40) : null;
  const results = buildStudentResults(courses);
  const selected = semesterParam
    ? results.semesters.filter((s) => s.semester === semesterParam)
    : results.semesters;

  if (selected.length === 0) return jsonError("No results found for the requested semester.", 404);

  const issuedAt = new Date().toISOString();
  const token = signTranscriptPayload({
    prn: student.prn || student.email || student.id,
    studentName: student.fullName,
    schoolCode: student.schoolCode,
    semester: semesterParam ?? "Consolidated",
    publishedCount: selected.reduce((sum, s) => sum + s.courses.length, 0),
    cgpa: results.cgpa === null ? null : Math.round(results.cgpa * 100) / 100,
    meanAssessmentPct: null,
    issuedAt,
    kind: semesterParam ? "gradecard" : "transcript",
    creditsEarned: results.degreeAudit.totalCreditsEarned,
  });

  // A transcript that verifies against localhost is useless outside the dev box.
  const appUrl = process.env.APP_URL || `https://${process.env.VERCEL_URL ?? "marq.saiuniversity.edu.in"}`;
  const verifyUrl = `${appUrl.replace(/\/$/, "")}/verify?token=${encodeURIComponent(token)}`;

  const blocks: PdfSemesterBlock[] = selected.map((semester) => {
    const allComplete = semester.courses.length > 0 && semester.courses.every((c) => c.isComplete);
    return {
      semester: semester.semester,
      sgpa: allComplete ? semester.sgpa : semester.provisionalSgpa,
      isProvisional: !allComplete,
      creditsEarned: semester.creditsEarned,
      courses: semester.courses.map((course) => ({
        code: course.courseCode,
        title: course.courseTitle,
        credits: course.credits,
        grade: course.grade ?? "-",
        points: course.gradePoints,
        pct: course.pct,
        status: course.isComplete ? "complete" : "in-progress",
      })),
    };
  });

  const pdf = await renderAcademicRecord({
    student: {
      name: student.fullName,
      prn: student.prn || student.applicationNo || student.id,
      school: student.schoolCode,
      email: student.email || guard.email,
    },
    semesters: blocks,
    cgpa: results.cgpa,
    totalCreditsEarned: results.degreeAudit.totalCreditsEarned,
    targetCredits: results.degreeAudit.targetCredits,
    verifyUrl,
    issuedAt: new Date(issuedAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
    kind: semesterParam ? "gradecard" : "transcript",
    semester: semesterParam ?? undefined,
  });

  const filename = semesterParam
    ? `gradecard_${(student.prn || student.id).slice(0, 20)}_${semesterParam}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_")
    : `transcript_${(student.prn || student.id).slice(0, 20)}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_");

  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store, private",
    },
  });
}
