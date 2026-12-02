import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_OFFERINGS, DEMO_RECHECKS } from "@/lib/demo/mockData";
import { offeringIdsForUser } from "@/lib/auth/offeringAccess";
import { isOversight } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json({ offerings: DEMO_OFFERINGS, rechecks: DEMO_RECHECKS });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (!["faculty", "admin", "ta", "hod", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Staff access required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  const baseSelect =
    "id, semester, section_label, section_kind, faculty_user_id, courses(code, title, school_code), assessments(id, title, max_marks, status, published_at, recheck_closes_at)";

  // Admins and the exam cell see everything; a HOD sees their school.
  if (isOversight(user.role)) {
    let query = supabase.from("course_offerings").select(baseSelect);
    if (user.role === "hod" && user.schoolCode) {
      query = query.eq("courses.school_code", user.schoolCode);
    }
    const { data, error } = await query;
    if (error) return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });
    return NextResponse.json(
      { offerings: data ?? [], scope: user.role },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  // Faculty and TAs: owner, co-teacher and TA assignments all count.
  const ids = await offeringIdsForUser(user.id, user.role as never);
  if (!ids || ids.length === 0) {
    return NextResponse.json({ offerings: [] }, { headers: { "Cache-Control": "no-store, private" } });
  }

  const { data, error } = await supabase.from("course_offerings").select(baseSelect).in("id", ids);
  if (error) return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });

  return NextResponse.json(
    { offerings: data ?? [] },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
