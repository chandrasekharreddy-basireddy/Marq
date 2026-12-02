import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const publishSchema = z.object({
  assessmentId: z.string().uuid(),
  status: z.enum(["draft", "published"]),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true });
  }

  const user = await getSessionUser();
  if (!user || (user.role !== "faculty" && user.role !== "admin")) {
    return NextResponse.json({ error: "Faculty or Admin access required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = publishSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid assessmentId and status are required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: assessment } = await supabase
    .from("assessments")
    .select("id, title, course_offerings!inner(faculty_user_id, semester)")
    .eq("id", parsed.data.assessmentId)
    .maybeSingle();

  if (!assessment) {
    return NextResponse.json({ error: "Assessment not found." }, { status: 404 });
  }

  const offeringData = assessment.course_offerings as unknown as { faculty_user_id: string | null; semester: string };
  if (user.role === "faculty" && offeringData.faculty_user_id !== user.id) {
    return NextResponse.json({ error: "You do not have permission to publish this assessment." }, { status: 403 });
  }

  const { data: semRow } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", offeringData.semester)
    .maybeSingle();
  if (semRow?.is_locked) {
    return NextResponse.json({ error: `Semester '${offeringData.semester}' is frozen and read-only.` }, { status: 423 });
  }

  const { error } = await supabase
    .from("assessments")
    .update({
      status: parsed.data.status,
      published_at: parsed.data.status === "published" ? new Date().toISOString() : null,
      published_by: parsed.data.status === "published" ? user.id : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.assessmentId);

  if (error) {
    return NextResponse.json({ error: "Could not update assessment status." }, { status: 500 });
  }

  await logSecurityEvent(
    user.id,
    parsed.data.status === "published" ? "MARKS_PUBLISHED" : "MARKS_UNPUBLISHED",
    assessment.id,
    getClientIp(req),
    { title: assessment.title }
  );

  return NextResponse.json({ ok: true, status: parsed.data.status });
}
