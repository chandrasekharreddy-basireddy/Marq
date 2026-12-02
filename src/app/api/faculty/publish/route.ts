import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { notifyUsers } from "@/lib/notify";
import { marksPublishedEmail } from "@/lib/notify/email";

export const maxDuration = 60;

const publishSchema = z.object({
  assessmentId: z.string().uuid(),
  status: z.enum(["draft", "published"]),
});

/** Days a student has to raise a recheck after publication. */
function recheckWindowDays(): number {
  const raw = Number(process.env.RECHECK_WINDOW_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : 7;
}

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
    .select(
      "id, title, course_offerings!inner(id, faculty_user_id, semester, section_label, courses!inner(code, title))"
    )
    .eq("id", parsed.data.assessmentId)
    .maybeSingle();

  if (!assessment) {
    return NextResponse.json({ error: "Assessment not found." }, { status: 404 });
  }

  const offeringData = assessment.course_offerings as unknown as {
    id: string;
    faculty_user_id: string | null;
    semester: string;
    section_label: string;
    courses: { code: string; title: string };
  };

  // Co-teachers have the same rights as the owning instructor.
  const access = await resolveOfferingAccess(user.id, user.role as never, {
    id: offeringData.id,
    faculty_user_id: offeringData.faculty_user_id,
  });
  if (!access.allowed) {
    return NextResponse.json({ error: "You do not have permission to publish this assessment." }, { status: 403 });
  }

  const { data: semRow } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", offeringData.semester.trim())
    .maybeSingle();
  if (semRow?.is_locked) {
    return NextResponse.json({ error: `Semester '${offeringData.semester}' is frozen and read-only.` }, { status: 423 });
  }

  const publishing = parsed.data.status === "published";
  const now = new Date();
  const closesAt = publishing
    ? new Date(now.getTime() + recheckWindowDays() * 24 * 60 * 60 * 1000).toISOString()
    : null;

  const { error } = await supabase
    .from("assessments")
    .update({
      status: parsed.data.status,
      published_at: publishing ? now.toISOString() : null,
      published_by: publishing ? user.id : null,
      recheck_closes_at: closesAt,
      updated_at: now.toISOString(),
    })
    .eq("id", parsed.data.assessmentId);

  if (error) {
    return NextResponse.json({ error: "Could not update assessment status." }, { status: 500 });
  }

  await logSecurityEvent(
    user.id,
    publishing ? "MARKS_PUBLISHED" : "MARKS_UNPUBLISHED",
    assessment.id,
    getClientIp(req),
    { title: assessment.title }
  );

  // Tell the students. Best effort: a notification failure never undoes a publish.
  let notified = { inApp: 0, push: 0, emails: 0 };
  if (publishing) {
    try {
      const { data: enrolled } = await supabase
        .from("enrollments")
        .select("students!inner(user_id, full_name, email)")
        .eq("offering_id", offeringData.id);

      const recipients = (enrolled ?? [])
        .map((row) => (row as unknown as { students: { user_id: string | null } }).students)
        .filter((s) => Boolean(s.user_id)) as Array<{ user_id: string; full_name: string; email: string }>;

      const userIds = recipients.map((s) => s.user_id);
      if (userIds.length > 0) {
        const course = offeringData.courses;
        const result = await notifyUsers({
          userIds,
          kind: "marks_published",
          title: `Marks published: ${assessment.title}`,
          body: `${course.code} ${course.title} - ${assessment.title} is now visible. Recheck closes in ${recheckWindowDays()} days.`,
          link: "/",
          maxEmails: 100,
          email: (recipient) => {
            const content = marksPublishedEmail({
              name: recipient.fullName,
              courseTitle: course.title,
              courseCode: course.code,
              assessmentTitles: [assessment.title as string],
              appUrl: process.env.APP_URL || "http://localhost:3000",
            });
            return content;
          },
        });
        notified = { inApp: result.inApp, push: result.push, emails: result.emails };
      }
    } catch {
      // Notifications are not allowed to break the publish.
    }
  }

  return NextResponse.json({
    ok: true,
    status: parsed.data.status,
    recheckClosesAt: closesAt,
    notified,
  });
}
