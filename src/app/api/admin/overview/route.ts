import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_AUDIT_LOGS, DEMO_STAFF_ALLOWLIST } from "@/lib/demo/mockData";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json({
      stats: { totalUsers: 412, totalStudents: 386, publishedAssessments: 28, brevoSentToday: 14 },
      staffAllowlist: DEMO_STAFF_ALLOWLIST,
      auditLogs: DEMO_AUDIT_LOGS,
    });
  }

  const user = await getSessionUser();
  if (!user || !["admin", "dean", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Oversight access required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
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
