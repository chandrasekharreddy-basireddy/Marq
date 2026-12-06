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

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * GET /api/faculty/offerings/[id]/analytics
 *
 * Per-assessment distribution plus the students trending toward a fail, so a
 * faculty member can act before the semester ends rather than after.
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

  // ---- per-assessment item analysis ----------------------------------------
  const perAssessment = assessments.map((assessment) => {
    const cells = marks.filter((m) => m.assessmentId === assessment.id);
    const scored = cells.filter((m) => m.attendanceStatus === "present" && typeof m.score === "number");
    const pcts = scored.map((m) => ((m.score as number) / (assessment.maxMarks || 100)) * 100);
    const absent = cells.filter((m) => m.attendanceStatus === "absent").length;
    const exempt = cells.filter((m) => m.attendanceStatus === "exempt").length;
    const graded = scored.length + absent;
    const buckets = Array.from({ length: 10 }, (_, i) => ({
      label: `${i * 10}-${i === 9 ? 100 : i * 10 + 9}`,
      count: 0,
    }));
    for (const pct of pcts) {
      const idx = Math.min(9, Math.max(0, Math.floor(pct / 10)));
      buckets[idx].count++;
    }
    return {
      id: assessment.id,
      title: assessment.title,
      maxMarks: assessment.maxMarks,
      status: assessment.status,
      graded,
      notGraded: roster.length - graded,
      absent,
      exempt,
      meanPct: pcts.length ? round1(pcts.reduce((s, n) => s + n, 0) / pcts.length) : null,
      medianPct: pcts.length ? round1(median(pcts) as number) : null,
      highestPct: pcts.length ? round1(Math.max(...pcts)) : null,
      lowestPct: pcts.length ? round1(Math.min(...pcts)) : null,
      passRatePct: pcts.length ? round1((pcts.filter((p) => p >= 40).length / pcts.length) * 100) : null,
      buckets,
    };
  });

  // ---- per-student standing -------------------------------------------------
  const rows = buildResultCourses(offering, roster, assessments, marks, { publishedOnly: false });
  const students = rows.map(({ student, course }) => {
    const result = computeCourseResult(course);
    const absentCount = course.marks.filter((m) => m.attendanceStatus === "absent").length;
    return {
      studentId: student.studentId,
      prn: student.prn,
      name: student.fullName,
      email: student.email,
      pct: result.pct,
      grade: result.grade,
      completedWeight: result.completedWeight,
      remainingWeight: result.remainingWeight,
      absentCount,
      atRisk: (result.pct ?? 100) < 50 || absentCount >= 2,
    };
  });

  const classPcts = students.map((s) => s.pct).filter((p): p is number => typeof p === "number");

  return NextResponse.json({
    offering: {
      id: offering.id,
      course: offering.course,
      semester: offering.semester,
      sectionLabel: offering.sectionLabel,
    },
    classSize: roster.length,
    classMeanPct: classPcts.length ? round1(classPcts.reduce((s, n) => s + n, 0) / classPcts.length) : null,
    classMedianPct: classPcts.length ? round1(median(classPcts) as number) : null,
    assessments: perAssessment,
    students: students.sort((a, b) => (a.pct ?? 999) - (b.pct ?? 999)),
    atRisk: students.filter((s) => s.atRisk),
  }, { headers: { "Cache-Control": "no-store, private" } });
}
