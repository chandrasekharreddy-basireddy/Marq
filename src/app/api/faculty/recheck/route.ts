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
  if (!user || (user.role !== "faculty" && user.role !== "admin")) {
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
  const { data: ticket } = await supabase
    .from("recheck_tickets")
    .select("id, status, mark_id, student_id, marks!inner(id, score, assessments!inner(id, title, max_marks, course_offerings!inner(id, faculty_user_id, semester, courses!inner(code, title))))")
    .eq("id", parsed.data.ticketId)
    .maybeSingle();

  if (!ticket) {
    return NextResponse.json({ error: "Recheck ticket not found." }, { status: 404 });
  }

  const markObj = ticket.marks as unknown as {
    id: string;
    score: number | null;
    assessments: { id: string; max_marks: number; course_offerings: { faculty_user_id: string | null; semester: string } };
  };

  const offeringRef = markObj.assessments.course_offerings as unknown as {
    id: string;
    faculty_user_id: string | null;
    semester: string;
    courses: { code: string; title: string };
  };
  const access = await resolveOfferingAccess(user.id, user.role as never, {
    id: offeringRef.id,
    faculty_user_id: offeringRef.faculty_user_id,
  });
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this offering." }, { status: 403 });
  }

  // A closed ticket cannot be resolved again: the second pass would record the
  // first pass's score as `previous_score` and re-send the same email. The score
  // range is checked here too, now that the assessment's max is known.
  const plan = planRecheckResolution({
    currentStatus: (ticket as { status: string }).status,
    nextStatus: parsed.data.status,
    newScore: parsed.data.newScore ?? null,
    previousScore: markObj.score === null ? null : Number(markObj.score),
    maxMarks: Number(markObj.assessments.max_marks),
  });
  if (!plan.ok) {
    return NextResponse.json({ error: plan.error }, { status: plan.code });
  }

  // Enforce Semester Freeze
  const { data: sem } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", offeringRef.semester.trim())
    .maybeSingle();
  if (sem?.is_locked) {
    return NextResponse.json({ error: "This semester is frozen and archived. Marks cannot be modified." }, { status: 423 });
  }

  const previousScore = markObj.score === null ? null : Number(markObj.score);
  const updatedScore = plan.updatedScore;

  if (plan.appliesScore) {
    // The write is checked. It can fail on its own: `trg_mark_enrolment` refuses
    // a mark whose enrolment has since gone, `trg_marks_attribution` refuses a
    // missing author. Resolving the ticket anyway told the student their mark
    // was now 9 when the database still held 6, emailed them that, and deleted
    // the offering's locked snapshot on the way out.
    const { error: markErr } = await supabase
      .from("marks")
      .update({ score: updatedScore, attendance_status: "present", updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", markObj.id);
    if (markErr) {
      return NextResponse.json(
        { error: "Could not update the mark. The recheck is still open — try again." },
        { status: 500 }
      );
    }
  }

  const { error: ticketErr } = await supabase
    .from("recheck_tickets")
    .update({
      status: parsed.data.status,
      faculty_response: parsed.data.facultyResponse,
      previous_score: previousScore,
      updated_score: updatedScore,
      resolved_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", ticket.id);
  if (ticketErr) {
    return NextResponse.json(
      { error: "Could not save the recheck resolution. Try again." },
      { status: 500 }
    );
  }

  // The snapshot is what the transcript reads. If a recheck moved a score, the
  // locked result must be refreshed or the two disagree forever.
  //
  // `marks!inner` is a to-one embed, so the row is an object, not an array. The
  // old `ticket.marks?.[0]` read was always undefined and the delete never ran.
  if (plan.appliesScore) {
    const { data: affected } = await supabase
      .from("course_results")
      .select("student_id")
      .eq("offering_id", offeringRef.id);

    await supabase.from("course_results").delete().eq("offering_id", offeringRef.id);

    // The term is no longer final either: a locked SGPA that no longer matches
    // its marks is exactly the disagreement the snapshot exists to prevent.
    const affectedStudents = Array.from(new Set((affected ?? []).map((r) => r.student_id as string)));
    if (affectedStudents.length > 0) {
      await supabase
        .from("semester_results")
        .update({ sgpa: null, is_complete: false, computed_at: new Date().toISOString() })
        .in("student_id", affectedStudents)
        .eq("semester", offeringRef.semester.trim());
    }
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
      .eq("id", (ticket as { student_id: string }).student_id)
      .maybeSingle();

    if (studentRow?.user_id) {
      const assessmentTitle = (markObj.assessments as unknown as { title: string }).title;
      const outcome = parsed.data.status.replace(/_/g, " ");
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
            appUrl: process.env.APP_URL || "http://localhost:3000",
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
