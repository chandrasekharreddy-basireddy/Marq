import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { notifyUsers } from "@/lib/notify";
import { recheckUpdateEmail } from "@/lib/notify/email";
import { planRecheckResolution } from "@/lib/academics/recheckResolution";

const resolveSchema = z.object({
  ticketId: z.string().uuid(),
  status: z.enum(["under_review", "resolved_updated", "resolved_unchanged", "rejected"]),
  facultyResponse: z.string().trim().min(4).max(1000),
  newScore: z.number().min(0).max(500).nullable().optional(),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "faculty" && user.role !== "admin") {
    return NextResponse.json({ error: "Faculty or Admin access required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = resolveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid recheck resolution payload." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: ticket, error: ticketReadErr } = await supabase
    .from("recheck_tickets")
    .select("id, status, mark_id, student_id, marks!inner(id, score, assessments!inner(id, title, max_marks, course_offerings!inner(id, faculty_user_id, semester, courses!inner(code, title, school_code))))")
    .eq("id", parsed.data.ticketId)
    .maybeSingle();

  if (ticketReadErr) {
    return NextResponse.json({ error: "Could not load recheck ticket." }, { status: 500 });
  }
  if (!ticket) {
    return NextResponse.json({ error: "Recheck ticket not found." }, { status: 404 });
  }

  const markObj = ticket.marks as unknown as {
    id: string;
    score: number | null;
    assessments: {
      id: string;
      title: string;
      max_marks: number;
      course_offerings: {
        id: string;
        faculty_user_id: string | null;
        semester: string;
        courses: { code: string; title: string; school_code: string };
      };
    };
  };

  const offeringRef = markObj.assessments.course_offerings;
  const access = await resolveOfferingAccess(
    user.id,
    user.role,
    {
      id: offeringRef.id,
      faculty_user_id: offeringRef.faculty_user_id,
      school_code: offeringRef.courses.school_code,
    },
    user.schoolCode
  );
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this offering." }, { status: 403 });
  }

  const currentStatus = (ticket as { status: string }).status;
  const plan = planRecheckResolution({
    currentStatus,
    nextStatus: parsed.data.status,
    newScore: parsed.data.newScore ?? null,
    previousScore: markObj.score === null ? null : Number(markObj.score),
    maxMarks: Number(markObj.assessments.max_marks),
  });
  if (!plan.ok) {
    return NextResponse.json({ error: plan.error }, { status: plan.code });
  }

  // Enforce Semester Freeze — fail closed if lock status cannot be verified.
  const { data: sem, error: semErr } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", offeringRef.semester.trim())
    .maybeSingle();
  if (semErr) {
    return NextResponse.json({ error: "Could not check semester lock status." }, { status: 500 });
  }
  if (sem?.is_locked) {
    return NextResponse.json({ error: "This semester is frozen and archived. Marks cannot be modified." }, { status: 423 });
  }

  const previousScore = markObj.score === null ? null : Number(markObj.score);
  const updatedScore = plan.updatedScore;
  const studentId = (ticket as { student_id: string }).student_id;

  // Claim the ticket state transition optimistically before touching the mark
  // so two concurrent POSTs cannot both resolve and email the student twice.
  const { data: movedTicket, error: ticketErr } = await supabase
    .from("recheck_tickets")
    .update({
      status: parsed.data.status,
      faculty_response: parsed.data.facultyResponse,
      previous_score: previousScore,
      updated_score: updatedScore,
      resolved_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", ticket.id)
    .eq("status", currentStatus)
    .select("id");
  if (ticketErr) {
    return NextResponse.json(
      { error: "Could not save the recheck resolution. Try again." },
      { status: 500 }
    );
  }
  if (!movedTicket || movedTicket.length === 0) {
    return NextResponse.json(
      { error: "This recheck was updated by someone else. Reload and try again." },
      { status: 409 }
    );
  }

  if (plan.appliesScore) {
    const { error: markErr } = await supabase
      .from("marks")
      .update({ score: updatedScore, attendance_status: "present", updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", markObj.id);
    if (markErr) {
      // Revert the ticket claim so the recheck remains open and retryable.
      await supabase
        .from("recheck_tickets")
        .update({
          status: currentStatus,
          faculty_response: null,
          previous_score: null,
          updated_score: null,
          resolved_by: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", ticket.id);
      return NextResponse.json(
        { error: "Could not update the mark. The recheck is still open — try again." },
        { status: 500 }
      );
    }

    // Only this student's mark changed — invalidate only this student's locked
    // snapshot so the rest of the cohort keeps their official results.
    await supabase
      .from("course_results")
      .delete()
      .eq("offering_id", offeringRef.id)
      .eq("student_id", studentId);

    await supabase
      .from("semester_results")
      .update({ sgpa: null, is_complete: false, computed_at: new Date().toISOString() })
      .eq("student_id", studentId)
      .eq("semester", offeringRef.semester.trim());
  }

  // Timeline entry + a notification the student will actually see.
  await supabase.from("recheck_events").insert({
    ticket_id: ticket.id,
    actor_user_id: user.id,
    // recheck_events.event only accepts submitted/viewed/resolved_* /rejected.
    event:
      parsed.data.status === "under_review"
        ? "viewed"
        : parsed.data.status === "rejected"
          ? "rejected"
          : parsed.data.status,
    note: parsed.data.facultyResponse?.slice(0, 500) ?? null,
  });

  try {
    const { data: studentRow } = await supabase
      .from("students")
      .select("user_id, full_name, email")
      .eq("id", studentId)
      .maybeSingle();

    if (studentRow?.user_id) {
      const assessmentTitle = markObj.assessments.title;
      const outcome = parsed.data.status.replace(/_/g, " ");
      const appUrl = process.env.APP_URL || "https://marq.saiuniversity.edu.in";
      await notifyUsers({
        userIds: [studentRow.user_id as string],
        kind: "recheck_update",
        title: `Recheck ${outcome}`,
        body: `${assessmentTitle}: your recheck was ${outcome}.`,
        link: "/",
        email: () =>
          recheckUpdateEmail({
            name: (studentRow.full_name as string) || "Student",
            courseTitle: offeringRef.courses.title,
            assessmentTitle,
            outcome,
            previousScore,
            updatedScore,
            appUrl,
          }),
      });
    }
  } catch {
    // Notification failures must not fail the resolution.
  }

  await logSecurityEvent(user.id, "RECHECK_RESOLVED", ticket.id, getClientIp(req), {
    status: parsed.data.status,
    previousScore,
    updatedScore,
  });

  return NextResponse.json({ ok: true, previousScore, updatedScore });
}
