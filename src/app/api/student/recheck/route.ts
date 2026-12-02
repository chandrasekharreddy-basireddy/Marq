import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const recheckSchema = z.object({
  markId: z.string().uuid(),
  reason: z.string().trim().min(10).max(1000),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true, message: "Recheck ticket submitted in Demo Mode." });
  }

  const user = await getSessionUser();
  if (!user || user.role !== "student") {
    return NextResponse.json({ error: "Student authentication required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = recheckSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Provide a valid mark reference and a reason (10–1000 characters)." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  let { data: student } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!student) {
    const byEmail = await supabase.from("students").select("id").eq("email", user.email).maybeSingle();
    student = byEmail.data;
  }

  if (!student) {
    return NextResponse.json({ error: "Student profile not linked." }, { status: 404 });
  }

  // SECURITY (IDOR + Draft Prevention): Verify mark belongs to THIS student AND is published
  const { data: markRow } = await supabase
    .from("marks")
    .select("id, assessments!inner(status, recheck_closes_at, course_offerings!inner(semester))")
    .eq("id", parsed.data.markId)
    .eq("student_id", student.id)
    .eq("assessments.status", "published")
    .maybeSingle();

  if (!markRow) {
    return NextResponse.json({ error: "Published mark record not found." }, { status: 404 });
  }
  const markAssessment = markRow.assessments as unknown as {
    recheck_closes_at: string | null;
    course_offerings: { semester: string };
  };
  const semName = markAssessment.course_offerings.semester;
  const { data: semRow } = await supabase.from("semesters").select("is_locked").eq("name", semName.trim()).maybeSingle();
  if (semRow?.is_locked) {
    return NextResponse.json({ error: `Semester '${semName}' is frozen. Recheck requests are closed.` }, { status: 423 });
  }

  // The recheck window closes a fixed number of days after publication.
  if (markAssessment.recheck_closes_at && new Date(markAssessment.recheck_closes_at).getTime() < Date.now()) {
    return NextResponse.json(
      {
        error: `The recheck window for this assessment closed on ${new Date(markAssessment.recheck_closes_at).toLocaleDateString("en-GB")}.`,
        closesAt: markAssessment.recheck_closes_at,
      },
      { status: 410 }
    );
  }

  const { data: ticket, error } = await supabase
    .from("recheck_tickets")
    .insert({
      mark_id: parsed.data.markId,
      student_id: student.id,
      reason: parsed.data.reason,
      status: "open",
    })
    .select("id, status, created_at")
    .single();

  if (error) {
    return NextResponse.json({ error: "Failed to submit recheck request." }, { status: 500 });
  }

  await supabase.from("recheck_events").insert({
    ticket_id: ticket.id,
    actor_user_id: user.id,
    event: "submitted",
    note: parsed.data.reason.slice(0, 500),
  });

  await logSecurityEvent(user.id, "RECHECK_SUBMITTED", ticket.id, getClientIp(req));
  return NextResponse.json({ ok: true, ticket }, { status: 201 });
}
