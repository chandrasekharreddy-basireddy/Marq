import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { fetchAllRows } from "@/lib/db/paged";
import { computeAnonymousClassStats } from "@/lib/academics/gradeSimulator";
import { resolveStudent } from "@/lib/academics/studentData";

/**
 * GET /api/student/class-stats
 *
 * Anonymous distribution for every published assessment the student holds.
 * The privacy floor lives in computeAnonymousClassStats: fewer than 5 graded
 * students returns null, so a small seminar cannot be de-anonymised.
 */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["student"]);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();
  const student = await resolveStudent(supabase, guard.id, guard.email);
  if (!student) return jsonError("No student profile is linked to this account.", 404);

  const { data: ownMarks, error: ownErr } = await supabase
    .from("marks")
    .select("assessment_id, score, attendance_status, assessments!inner(id, max_marks, status)")
    .eq("student_id", student.id)
    .eq("assessments.status", "published")
    .eq("assessments.show_class_stats", true);

  if (ownErr) return jsonError("Could not load class statistics.", 500);

  const own = ((ownMarks ?? []) as unknown as Array<{
    assessment_id: string;
    score: number | null;
    attendance_status: string;
    assessments: { id: string; max_marks: number };
    // A withheld mark has no score the student may see; placing it against the
    // cohort distribution would hand the raw score back as a percentile.
  }>).filter((m) => m.attendance_status !== "withheld");

  if (own.length === 0)
    return NextResponse.json({ stats: {} }, { headers: { "Cache-Control": "no-store, private" } });

  const ids = Array.from(new Set(own.map((m) => m.assessment_id)));
  const maxByAssessment = new Map<string, number>();
  for (const m of own) maxByAssessment.set(m.assessment_id, Number(m.assessments.max_marks));

  const allMarks: Array<{ id: string; assessment_id: string; score: number | null }> = [];
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const slice = ids.slice(i, i + 100);
      const batch = await fetchAllRows<{ id: string; assessment_id: string; score: number | null }>((from, to) =>
        supabase
          .from("marks")
          .select("id, assessment_id, score")
          .in("assessment_id", slice)
          .eq("attendance_status", "present")
          .order("id")
          .range(from, to)
      );
      allMarks.push(...batch);
    }
  } catch {
    return jsonError("Could not load class statistics.", 500);
  }

  const grouped = new Map<string, number[]>();
  for (const r of allMarks) {
    if (r.score === null) continue;
    const max = maxByAssessment.get(r.assessment_id) || 100;
    const pct = (Number(r.score) / max) * 100;
    const list = grouped.get(r.assessment_id) ?? [];
    list.push(pct);
    grouped.set(r.assessment_id, list);
  }

  const stats: Record<string, unknown> = {};
  for (const m of own) {
    if (stats[m.assessment_id] !== undefined) continue;
    const max = maxByAssessment.get(m.assessment_id) || 100;
    const ownPct = m.score === null ? null : (Number(m.score) / max) * 100;
    stats[m.assessment_id] = computeAnonymousClassStats(grouped.get(m.assessment_id) ?? [], ownPct);
  }

  return NextResponse.json({ stats }, { headers: { "Cache-Control": "no-store, private" } });
}
