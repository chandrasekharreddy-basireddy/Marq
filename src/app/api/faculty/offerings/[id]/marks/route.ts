import { NextRequest, NextResponse } from "next/server";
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

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/faculty/offerings/[id]/marks
 *
 * Every mark for the offering, in the shape the publish/quick-edit panel
 * renders, plus the class distribution the grading curve needs. This replaced
 * the demo marks the panel used to show in production.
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

  const [roster, assessments] = await Promise.all([
    loadRoster(supabase, id),
    loadAssessments(supabase, id),
  ]);
  const marks = await loadMarks(supabase, assessments.map((a) => a.id));

  const studentById = new Map(roster.map((s) => [s.studentId, s]));
  const assessmentById = new Map(assessments.map((a) => [a.id, a]));

  const rows = marks
    .map((m) => {
      const student = studentById.get(m.studentId);
      const assessment = assessmentById.get(m.assessmentId);
      if (!student || !assessment) return null;
      return {
        markId: m.markId,
        assessmentId: m.assessmentId,
        courseCode: offering.course.code,
        courseTitle: offering.course.title,
        assessmentTitle: assessment.title,
        studentName: student.fullName,
        prn: student.prn ?? "",
        maxMarks: assessment.maxMarks,
        score: m.score,
        attendanceStatus: m.attendanceStatus,
        status: assessment.status,
        workflowState: assessment.workflowState,
        submissionDeadline: assessment.submissionDeadline,
        publishedAt: assessment.publishedAt,
      };
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  // Class distribution (percent per student) for the grading curve.
  const perStudent = buildResultCourses(offering, roster, assessments, marks, { publishedOnly: false });
  const distribution = perStudent
    .map(({ course }) => computeCourseResult(course).pct)
    .filter((p): p is number => typeof p === "number");

  return NextResponse.json(
    { marks: rows, distribution, assessments, roster: roster.length },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
