import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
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

  // One open ticket per mark, and no flood: a student cannot fill a faculty
  // queue with the same complaint twenty times.
  if (!(await checkRateLimit(`recheck:${user.id}`, 5, 3600))) {
    return NextResponse.json({ error: "Too many recheck requests. Try again in an hour." }, { status: 429 });
  }

  const supabase = getSupabaseAdmin();

  // Resolve the student before any per-student limit runs. The email fallback
  // used to sit after the cap, so a student row not yet linked to a user
  // skipped the check entirely and could open unlimited tickets.
  let { data: student } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!student) {
    const byEmail = await supabase
      .from("students")
      .select("id")
      .eq("email", user.email.toLowerCase())
      .maybeSingle();
    student = byEmail.data;
  }

  if (!student) {
    return NextResponse.json({ error: "Student profile not linked." }, { status: 404 });
  }

  // One open ticket per mark, and no flood: a student cannot fill a faculty
  // queue with the same complaint twenty times.
  const { data: open } = await supabase
    .from("recheck_tickets")
    .select("id, mark_id, status")
    .eq("student_id", student.id)
    .in("status", ["open", "under_review"])
    .limit(20);

  if ((open ?? []).some((t) => t.mark_id === parsed.data.markId)) {
    return NextResponse.json(
      { error: "You already have an open recheck for this mark." },
      { status: 409 }
    );
  }
  if ((open ?? []).length >= 3) {
    return NextResponse.json(
      { error: "You already have three rechecks open. Wait for those to be reviewed." },
      { status: 409 }
    );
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
