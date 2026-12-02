import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_OFFERINGS, DEMO_RECHECKS } from "@/lib/demo/mockData";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json({ offerings: DEMO_OFFERINGS, rechecks: DEMO_RECHECKS });
  }

  const user = await getSessionUser();
  if (!user || (user.role !== "faculty" && user.role !== "admin")) {
    return NextResponse.json({ error: "Faculty or Admin access required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("course_offerings")
    .select("id, semester, section_label, section_kind, faculty_user_id, courses(code, title, school_code), assessments(id, title, max_marks, status, published_at)");

  if (user.role === "faculty") {
    query = query.eq("faculty_user_id", user.id);
  }

  const { data: offerings, error } = await query;
  if (error) {
    return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });
  }

  return NextResponse.json(
    { offerings: offerings ?? [] },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
