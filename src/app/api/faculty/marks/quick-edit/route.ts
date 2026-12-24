import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";

const quickEditSchema = z.object({
  markId: z.string().uuid(),
  score: z.number().min(0).max(500).nullable(),
  attendanceStatus: z.enum(["present", "absent", "exempt", "pending"]),
  isMakeup: z.boolean().optional(),
  remarks: z.string().trim().max(300).nullable().optional(),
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

  const parsed = quickEditSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid quick-edit payload." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: markRow, error: markReadErr } = await supabase
    .from("marks")
    .select("id, score, assessments!inner(max_marks, status, workflow_state, submission_deadline, course_offerings!inner(id, faculty_user_id, semester, courses!inner(school_code)))")
    .eq("id", parsed.data.markId)
    .maybeSingle();

  if (markReadErr) {
    return NextResponse.json({ error: "Could not load mark record." }, { status: 500 });
  }
  if (!markRow) {
    return NextResponse.json({ error: "Mark record not found." }, { status: 404 });
  }

  const assess = markRow.assessments as unknown as {
    max_marks: number;
    status?: string;
    workflow_state?: string;
    submission_deadline?: string | null;
    course_offerings: {
      id: string;
      faculty_user_id: string | null;
      semester: string;
      courses: { school_code: string };
    };
  };

  if (assess.submission_deadline && new Date(assess.submission_deadline).getTime() < Date.now()) {
    return NextResponse.json(
      { error: "The submission window for this assessment has closed." },
      { status: 423 }
    );
  }
  const lockedState = assess.status === "published" ? "published" : assess.workflow_state;
  if (lockedState && ["submitted", "approved", "published"].includes(lockedState)) {
    return NextResponse.json(
      { error: "These marks are with the Dean or already published. Recall them before editing." },
      { status: 409 }
    );
  }

  const access = await resolveOfferingAccess(
    user.id,
    user.role,
    {
      id: assess.course_offerings.id,
      faculty_user_id: assess.course_offerings.faculty_user_id,
      school_code: assess.course_offerings.courses.school_code,
    },
    user.schoolCode
  );
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this course offering." }, { status: 403 });
  }

  const { data: sem, error: semErr } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", assess.course_offerings.semester.trim())
    .maybeSingle();
  if (semErr) {
    return NextResponse.json({ error: "Could not check semester lock status." }, { status: 500 });
  }
  if (sem?.is_locked) {
    return NextResponse.json({ error: "Semester is frozen. Unlock it in Admin Console before editing." }, { status: 423 });
  }

  if (parsed.data.score !== null && parsed.data.score > assess.max_marks) {
    return NextResponse.json({ error: `Score cannot exceed max marks (${assess.max_marks}).` }, { status: 400 });
  }

  const { error } = await supabase
    .from("marks")
    .update({
      score: parsed.data.attendanceStatus === "present" ? parsed.data.score : null,
      attendance_status: parsed.data.attendanceStatus,
      is_makeup: parsed.data.isMakeup ?? false,
      remarks: parsed.data.remarks ?? null,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", markRow.id);

  if (error) {
    return NextResponse.json({ error: "Failed to update mark." }, { status: 500 });
  }

  await logSecurityEvent(user.id, "MARK_QUICK_EDITED", markRow.id, getClientIp(req), {
    previousScore: markRow.score,
    nextScore: parsed.data.score,
    attendanceStatus: parsed.data.attendanceStatus,
    isMakeup: parsed.data.isMakeup ?? false,
  });

  return NextResponse.json({ ok: true });
}
