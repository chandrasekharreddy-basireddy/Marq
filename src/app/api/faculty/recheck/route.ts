import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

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
    .select("id, mark_id, marks!inner(id, score, assessments!inner(id, max_marks, course_offerings!inner(faculty_user_id, semester)))")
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

  if (user.role === "faculty" && markObj.assessments.course_offerings.faculty_user_id !== user.id) {
    return NextResponse.json({ error: "You are not assigned to this offering." }, { status: 403 });
  }

  // Enforce Semester Freeze
  const { data: sem } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", markObj.assessments.course_offerings.semester)
    .maybeSingle();
  if (sem?.is_locked) {
    return NextResponse.json({ error: "This semester is frozen and archived. Marks cannot be modified." }, { status: 423 });
  }

  const previousScore = markObj.score;
  let updatedScore = previousScore;

  if (parsed.data.status === "resolved_updated" && typeof parsed.data.newScore === "number") {
    if (parsed.data.newScore > markObj.assessments.max_marks) {
      return NextResponse.json({ error: `New score cannot exceed max marks (${markObj.assessments.max_marks}).` }, { status: 400 });
    }
    updatedScore = parsed.data.newScore;
    await supabase
      .from("marks")
      .update({ score: updatedScore, attendance_status: "present", updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", markObj.id);
  }

  await supabase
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

  await logSecurityEvent(user.id, "RECHECK_RESOLVED", ticket.id, getClientIp(req), {
    status: parsed.data.status,
    previousScore,
    updatedScore,
  });

  return NextResponse.json({ ok: true, previousScore, updatedScore });
}
