import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const staffSchema = z.object({
  email: z.string().min(5).max(254),
  assignedRole: z.enum(["ta", "faculty", "admin", "dean", "exam_cell"]),
  schoolCode: z.string().max(16).nullable().optional(),
  department: z.string().trim().max(120).optional(),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true });
  }

  const user = await getSessionUser();
  // Policy: only an administrator changes roles. The exam cell oversees results,
  // not the staff directory — it could previously demote admins and deans.
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin or Exam Cell access required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = staffSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid SaiU email and role required." }, { status: 400 });
  }

  // Only an admin may create oversight roles, and nobody may change their own.
  const OVERSIGHT = ["admin", "dean", "exam_cell"];
  if (user.role !== "admin" && OVERSIGHT.includes(parsed.data.assignedRole)) {
    return NextResponse.json(
      { error: "Only an administrator can assign oversight roles." },
      { status: 403 }
    );
  }
  if (parsed.data.email.trim().toLowerCase() === user.email.toLowerCase()) {
    return NextResponse.json({ error: "You cannot change your own role." }, { status: 403 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  const supabase = getSupabaseAdmin();

  const { error } = await supabase.from("staff_allowlist").upsert(
    {
      email,
      assigned_role: parsed.data.assignedRole,
      school_code: parsed.data.schoolCode ?? domainCheck.schoolCode,
      department: parsed.data.department ?? null,
      added_by: user.id,
    },
    { onConflict: "email" }
  );

  if (error) {
    return NextResponse.json({ error: "Failed to update staff allowlist." }, { status: 500 });
  }

  await supabase
    .from("users")
    .update({ role: parsed.data.assignedRole, updated_at: new Date().toISOString() })
    .eq("email", email);

  await logSecurityEvent(user.id, "STAFF_ALLOWLIST_UPDATED", email, getClientIp(req), {
    assignedRole: parsed.data.assignedRole,
  });

  return NextResponse.json({ ok: true });
}
