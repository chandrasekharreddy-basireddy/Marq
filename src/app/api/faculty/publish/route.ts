import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { notifyUsers } from "@/lib/notify";
import { marksPublishedEmail } from "@/lib/notify/email";
import {
  buildResultCourses,
  loadAssessments,
  loadMarks,
  loadOffering,
  loadRoster,
} from "@/lib/academics/offeringData";
import { computeCourseResult, isTermFinal, summariseLockedTerm } from "@/lib/academics/results";
import { fetchAllRows } from "@/lib/db/paged";

export const maxDuration = 60;

/** One locked `course_results` row, as the snapshot reads it back. */
interface LockedResultRow {
  student_id: string;
  offering_id: string | null;
  grade_points: number | string | null;
  credits: number | string | null;
  is_complete: boolean | null;
}

const schema = z.object({
  assessmentId: z.string().uuid(),
  /** draft | submitted | approved | published | rejected */
  action: z.enum(["draft", "submitted", "approved", "published", "rejected"]),
  note: z.string().trim().max(500).optional(),
});

/** Days a student has to raise a recheck after publication. */
function recheckWindowDays(): number {
  const raw = Number(process.env.RECHECK_WINDOW_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : 7;
}

/**
 * The marks workflow: DRAFT -> SUBMITTED -> APPROVED -> PUBLISHED.
 *
 * Faculty submit; the Dean approves; only the Exam Cell publishes. The rules are
 * mirrored in `assessment_transition_allowed()` so the database and the API
 * cannot disagree about who may move what.
 */
const TRANSITIONS: Record<string, string[]> = {
  "faculty:draft": ["submitted"],
  "faculty:submitted": ["draft"],
  "faculty:rejected": ["draft"],
  "ta:rejected": ["draft"],
  "ta:draft": ["submitted"],
  "ta:submitted": ["draft"],
  "dean:submitted": ["approved", "rejected"],
  "dean:approved": ["rejected"],
  "admin:submitted": ["approved", "rejected"],
  "admin:approved": ["published", "rejected"],
  "admin:published": ["approved"],
  "exam_cell:approved": ["published"],
  "exam_cell:published": ["approved"],
};

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true });
  }

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid assessmentId and action are required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: assessment } = await supabase
    .from("assessments")
    .select(
      "id, title, workflow_state, status, submission_deadline, course_offerings!inner(id, faculty_user_id, semester, section_label, courses!inner(code, title, school_code))"
    )
    .eq("id", parsed.data.assessmentId)
    .maybeSingle();

  if (!assessment) return NextResponse.json({ error: "Assessment not found." }, { status: 404 });

  const offering = assessment.course_offerings as unknown as {
    id: string;
    faculty_user_id: string | null;
    semester: string;
    section_label: string;
    courses: { code: string; title: string; school_code: string };
  };

  // Teaching access first; oversight roles are handled by the transition table.
  if (user.role === "faculty" || user.role === "ta") {
    const access = await resolveOfferingAccess(
      user.id,
      user.role,
      { id: offering.id, faculty_user_id: offering.faculty_user_id, school_code: offering.courses?.school_code },
      user.schoolCode
    );
    if (!access.allowed) {
      return NextResponse.json({ error: "You are not assigned to this course offering." }, { status: 403 });
    }
  }
  if (user.role === "dean") {
    const sameSchool =
      (user.schoolCode ?? "").toUpperCase() === (offering.courses?.school_code ?? "").toUpperCase();
    if (!sameSchool) {
      return NextResponse.json({ error: "This offering belongs to another school." }, { status: 403 });
    }
  }
  if (!["faculty", "ta", "dean", "admin", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "You cannot change marks for this offering." }, { status: 403 });
  }

  // A frozen semester accepts no new results and no rewritten weights.
  {
    const { data: term } = await supabase
      .from("semesters")
      .select("is_locked")
      .eq("name", offering.semester.trim())
      .maybeSingle();
    if (term?.is_locked) {
      return NextResponse.json(
        { error: `${offering.semester} is frozen. Ask the exam cell to reopen it.` },
        { status: 423 }
      );
    }
  }

  const from = (assessment.workflow_state as string) ?? (assessment.status === "published" ? "published" : "draft");
  const allowed = TRANSITIONS[`${user.role}:${from}`] ?? [];
  if (!allowed.includes(parsed.data.action)) {
    return NextResponse.json(
      {
        error:
          from === "submitted" && user.role === "faculty"
            ? "This assessment is waiting for the Dean. Recall it first to make changes."
            : `A ${from} assessment cannot move to ${parsed.data.action} from your role.`,
      },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    workflow_state: parsed.data.action,
    moderation_note: parsed.data.note ?? null,
  };
  if (parsed.data.action === "submitted") {
    patch.submitted_at = now;
    patch.submitted_by = user.id;
  }
  if (parsed.data.action === "approved") {
    patch.approved_at = now;
    patch.approved_by = user.id;
  }
  if (parsed.data.action === "published") {
    const closes = new Date(Date.now() + recheckWindowDays() * 86400_000).toISOString();
    patch.status = "published";
    patch.published_at = now;
    patch.published_by = user.id;
    patch.recheck_closes_at = closes;
  }
  if (parsed.data.action === "approved") {
    patch.status = "draft";
  }

  const { data: moved, error: updateErr } = await supabase
    .from("assessments")
    .update(patch)
    .eq("id", assessment.id)
    .eq("workflow_state", from) // optimistic: refuse a stale transition
    .select("id");

  if (updateErr) {
    return NextResponse.json({ error: "Could not update the assessment state." }, { status: 500 });
  }
  if (!moved || moved.length === 0) {
    // Somebody moved it between our read and our write. Say so instead of
    // reporting a success that never happened.
    return NextResponse.json(
      { error: "Someone else changed this assessment a moment ago. Reload and try again." },
      { status: 409 }
    );
  }

  await logSecurityEvent(user.id, `ASSESSMENT_${parsed.data.action.toUpperCase()}`, assessment.id, getClientIp(req), {
    from,
    to: parsed.data.action,
    role: user.role,
  });

  // Publishing is the moment results become official: snapshot them and tell
  // the students. Everything after this reads the snapshot, not live marks.
  if (parsed.data.action === "published") {
    await snapshotResults(offering.id, offering.semester.trim(), user.id);
    await notifyStudents(offering, assessment.id as string, assessment.title as string);
  }

  return NextResponse.json({ ok: true, state: parsed.data.action });
}

async function snapshotResults(offeringId: string, semester: string, actorId: string) {
  const supabase = getSupabaseAdmin();
  try {
    const [roster, assessments] = await Promise.all([
      loadRoster(supabase, offeringId),
      loadAssessments(supabase, offeringId),
    ]);
    const marks = await loadMarks(supabase, assessments.map((a) => a.id));
    const context = await loadOffering(supabase, offeringId);
    if (!context) return;
    const perStudent = buildResultCourses(context, roster, assessments, marks, { publishedOnly: true });

    const rows = perStudent.map(({ student, course }) => {
      const result = computeCourseResult(course);
      return {
        student_id: student.studentId,
        offering_id: offeringId,
        semester,
        pct: result.pct,
        grade: result.grade,
        grade_points: result.gradePoints,
        credits: course.credits,
        is_complete: result.isComplete,
        locked_at: new Date().toISOString(),
        locked_by: actorId,
      };
    });

    if (rows.length > 0) {
      await supabase.from("course_results").upsert(rows, { onConflict: "student_id,offering_id" });

      const byStudent = new Map<string, typeof rows>();
      for (const row of rows) {
        const list = byStudent.get(row.student_id) ?? [];
        list.push(row);
        byStudent.set(row.student_id, list);
      }
      // Recompute each student's semester SGPA from EVERY locked course in that
      // semester, not just this offering — otherwise publishing one subject
      // overwrites the semester result with a single course.
      const studentIds = Array.from(byStudent.keys());
      // 400 students × 6 courses is 2400 locked rows; PostgREST returns 1000 and
      // says nothing, so the missing courses made every term look unfinished and
      // the SGPA stayed null. Page the read, ordered by the unique pair.
      const allLocked = await fetchAllRows<LockedResultRow>((from, to) =>
        supabase
          .from("course_results")
          .select("student_id, offering_id, pct, grade, grade_points, credits, is_complete, semester")
          .in("student_id", studentIds)
          .eq("semester", semester.trim())
          .order("student_id")
          .order("offering_id")
          .range(from, to)
      );

      // What the student is actually enrolled in for this term: a locked SGPA is
      // only final when it covers all of it.
      const { data: semesterOfferings } = await supabase
        .from("course_offerings")
        .select("id")
        .eq("semester", semester.trim());
      const offeringIds = (semesterOfferings ?? []).map((o) => o.id as string);
      const enrolled =
        offeringIds.length > 0
          ? await fetchAllRows<{ student_id: string; offering_id: string }>((from, to) =>
              supabase
                .from("enrollments")
                .select("student_id, offering_id")
                .in("student_id", studentIds)
                .in("offering_id", offeringIds)
                .order("student_id")
                .order("offering_id")
                .range(from, to)
            )
          : [];

      const semRows = Array.from(byStudent.entries()).map(([studentId, own]) => {
        const list2 = allLocked.filter((r) => r.student_id === studentId);
        // The locked rows are the snapshot. They carry the grade points and
        // credits, so the SGPA is read off them directly: handing hollow
        // course shells to computeSemesterResults made it recompute each course
        // from an empty mark list, score it null, find nothing complete and
        // return a null SGPA — every term stayed open for good.
        const locked = (list2.length > 0 ? list2 : own).map((r) => ({
          offeringId: r.offering_id ?? offeringId,
          credits: r.credits ?? null,
          gradePoints: r.grade_points ?? null,
          isComplete: Boolean(r.is_complete),
        }));
        const summary = summariseLockedTerm(locked);
        const final = isTermFinal(
          enrolled.filter((e) => e.student_id === studentId).map((e) => e.offering_id),
          locked.map((c) => ({ offeringId: c.offeringId, isComplete: c.isComplete }))
        );
        return {
          student_id: studentId,
          semester,
          // Null rather than a number nobody can defend: the transcript shows
          // "incomplete" instead of a fabricated SGPA. A term is final only
          // once every enrolled course is locked and complete (policy C-05).
          sgpa: final ? summary.sgpa : null,
          credits_earned: summary.creditsEarned,
          is_complete: final && summary.sgpa !== null,
          computed_at: new Date().toISOString(),
          locked_at: new Date().toISOString(),
        };
      });
      await supabase.from("semester_results").upsert(semRows, { onConflict: "student_id,semester" });
    }
  } catch {
    // A snapshot failure must not undo a legitimate publish.
  }
}

async function notifyStudents(
  offering: { id: string; semester: string; section_label: string; courses: { code: string; title: string } },
  assessmentId: string,
  assessmentTitle: string
) {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("enrollments")
    .select("students!inner(user_id, full_name, email)")
    .eq("offering_id", offering.id);

  const recipients = (data ?? [])
    .map((row) => (row as unknown as { students: { user_id: string | null; full_name: string; email: string | null } }).students)
    .filter((s) => s.user_id);

  if (recipients.length === 0) return;

  const course = `${offering.courses.code} · ${offering.courses.title}`;
  const appUrl = process.env.APP_URL || "https://marq.saiuniversity.edu.in";

  // Enqueue rather than send: publishing 400 students must not run 400 mail
  // calls inside a 60-second budget. The cron job drains the queue.
  const rows = recipients.map((r) => {
    const mail = marksPublishedEmail({
      name: r.full_name,
      courseTitle: offering.courses.title,
      courseCode: offering.courses.code,
      assessmentTitles: [assessmentTitle],
      appUrl,
    });
    return {
      to_email: (r as { email?: string | null }).email ?? "",
      to_name: r.full_name,
      template_type: "marks_published",
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    };
  }).filter((r) => r.to_email);

  if (rows.length > 0) {
    await supabase.from("email_queue").insert(rows);
    // Drain straight away so mail is not held until the nightly cron. Best
    // effort: if this fails the cron still picks the rows up.
    const appUrl = process.env.APP_URL || "";
    if (appUrl) {
      void fetch(`${appUrl}/api/cron/drain-email`, {
        headers: process.env.CRON_SECRET ? { authorization: `Bearer ${process.env.CRON_SECRET}` } : {},
      }).catch(() => undefined);
    }
  }

  await notifyUsers({
    userIds: recipients.map((s) => s.user_id as string),
    kind: "marks_published",
    title: `${assessmentTitle} published`,
    body: `${course} — your marks are in the ledger.`,
    link: "/",
  });
}
