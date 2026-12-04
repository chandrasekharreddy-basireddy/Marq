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
  if (!user || (user.role !== "faculty" && user.role !== "admin")) {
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
  const { data: markRow } = await supabase
    .from("marks")
    .select("id, score, assessments!inner(max_marks, workflow_state, submission_deadline, course_offerings!inner(id, faculty_user_id, semester))")
    .eq("id", parsed.data.markId)
    .maybeSingle();

  if (!markRow) {
    return NextResponse.json({ error: "Mark record not found." }, { status: 404 });
  }

  const deadline = (markRow.assessments as unknown as { submission_deadline?: string | null }).submission_deadline;
  if (deadline && new Date(deadline).getTime() < Date.now()) {
    return NextResponse.json(
      { error: "The submission window for this assessment has closed." },
      { status: 423 }
    );
  }
  const lockedState = (markRow.assessments as unknown as { workflow_state?: string }).workflow_state;
  if (lockedState && ["submitted", "approved", "published"].includes(lockedState)) {
    return NextResponse.json(
      { error: "These marks are with the Dean or already published. Recall them before editing." },
      { status: 409 }
    );
  }

  const assess = markRow.assessments as unknown as {
    max_marks: number;
    course_offerings: { id: string; faculty_user_id: string | null; semester: string };
  };

  const access = await resolveOfferingAccess(user.id, user.role as never, {
    id: assess.course_offerings.id,
    faculty_user_id: assess.course_offerings.faculty_user_id,
  });
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this course offering." }, { status: 403 });
  }

  const { data: sem } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", assess.course_offerings.semester.trim())
    .maybeSingle();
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
