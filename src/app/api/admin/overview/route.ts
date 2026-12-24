import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_AUDIT_LOGS, DEMO_STAFF_ALLOWLIST } from "@/lib/demo/mockData";
import { offeringIdsForSchool } from "@/lib/auth/offeringAccess";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json(
      {
        stats: { totalUsers: 412, totalStudents: 386, publishedAssessments: 28, brevoSentToday: 14 },
        staffAllowlist: DEMO_STAFF_ALLOWLIST,
        auditLogs: DEMO_AUDIT_LOGS,
        semesters: [
          { name: "Spring 2026", is_locked: false },
          { name: "Fall 2025", is_locked: true },
        ],
      },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (!["admin", "dean", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Oversight access required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();

  if (user.role === "dean") {
    const school = (user.schoolCode ?? "").trim().toUpperCase();
    if (!school) {
      return NextResponse.json({ error: "Your account has no school assigned. Ask an administrator." }, { status: 403 });
    }
    let offeringIds: string[] = [];
    try {
      offeringIds = await offeringIdsForSchool(school);
    } catch {
      return NextResponse.json({ error: "Could not load school overview." }, { status: 500 });
    }

    const [studentsRes, atRiskRes, semRes] = await Promise.all([
      supabase.from("students").select("id", { count: "exact", head: true }).ilike("school_code", school),
      supabase.rpc("admin_at_risk", { p_limit: 500 }),
      supabase.from("semesters").select("name, is_locked").order("name", { ascending: false }),
    ]);

    let publishedAssessments = 0;
    for (let i = 0; i < offeringIds.length; i += 100) {
      const slice = offeringIds.slice(i, i + 100);
      const { count, error } = await supabase
        .from("assessments")
        .select("id", { count: "exact", head: true })
        .eq("status", "published")
        .in("offering_id", slice);
      if (error) return NextResponse.json({ error: "Could not count published assessments." }, { status: 500 });
      publishedAssessments += count ?? 0;
    }

    const schoolAtRisk = (atRiskRes.data ?? [])
      .filter((r: Record<string, unknown>) => String(r.school_code ?? "").trim().toUpperCase() === school)
      .slice(0, 20)
      .map((r: Record<string, unknown>) => ({
        studentId: r.student_id,
        prn: r.prn,
        name: r.full_name,
        school: r.school_code,
        absents: Number(r.absents ?? 0),
        avgPct: r.avg_pct === null ? null : Number(r.avg_pct),
      }));

    // Deans receive school-scoped metrics only; institution-wide audit logs and
    // the staff allowlist stay restricted to admin and exam_cell.
    return NextResponse.json(
      {
        stats: {
          totalUsers: 0,
          totalStudents: studentsRes.count ?? 0,
          publishedAssessments,
          brevoSentToday: 0,
        },
        staffAllowlist: [],
        auditLogs: [],
        atRisk: schoolAtRisk,
        semesters: semRes.data ?? [],
      },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [usersRes, studentsRes, pubRes, brevoRes, staffRes, auditRes, atRiskRes, semRes] = await Promise.all([
    supabase.from("users").select("id", { count: "exact", head: true }),
    supabase.from("students").select("id", { count: "exact", head: true }),
    supabase.from("assessments").select("id", { count: "exact", head: true }).eq("status", "published"),
    supabase.from("email_outbox").select("id", { count: "exact", head: true }).eq("status", "sent").gte("created_at", startOfDay.toISOString()),
    supabase.from("staff_allowlist").select("email, assigned_role, school_code, department, created_at").order("created_at", { ascending: false }),
    supabase.from("security_audit_logs").select("id, event_type, target_ref, ip_address, created_at").order("created_at", { ascending: false }).limit(40),
    // Computed from published marks; returns [] if the migration is not applied yet.
    supabase.rpc("admin_at_risk", { p_limit: 20 }),
    supabase.from("semesters").select("name, is_locked").order("name", { ascending: false }),
  ]);

  if (usersRes.error || studentsRes.error || pubRes.error || brevoRes.error || staffRes.error || auditRes.error || semRes.error) {
    return NextResponse.json({ error: "Could not load administration overview." }, { status: 500 });
  }

  return NextResponse.json(
    {
      stats: {
        totalUsers: usersRes.count ?? 0,
        totalStudents: studentsRes.count ?? 0,
        publishedAssessments: pubRes.count ?? 0,
        brevoSentToday: brevoRes.count ?? 0,
      },
      staffAllowlist: staffRes.data ?? [],
      auditLogs: auditRes.data ?? [],
      atRisk: (atRiskRes.data ?? []).map((r: Record<string, unknown>) => ({
        studentId: r.student_id,
        prn: r.prn,
        name: r.full_name,
        school: r.school_code,
        absents: Number(r.absents ?? 0),
        avgPct: r.avg_pct === null ? null : Number(r.avg_pct),
      })),
      semesters: semRes.data ?? [],
    },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
