import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const toggleSemSchema = z.object({
  name: z.string().trim().min(3).max(40),
  isLocked: z.boolean(),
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
  if (!["admin", "dean", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Oversight access required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = toggleSemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid semester name and lock flag required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("semesters").upsert(
    {
      name: parsed.data.name,
      is_locked: parsed.data.isLocked,
      locked_at: parsed.data.isLocked ? new Date().toISOString() : null,
      locked_by: parsed.data.isLocked ? user.id : null,
    },
    { onConflict: "name" }
  );

  if (error) {
    return NextResponse.json({ error: "Could not update semester lock state." }, { status: 500 });
  }

  await logSecurityEvent(
    user.id,
    parsed.data.isLocked ? "SEMESTER_FROZEN" : "SEMESTER_UNFROZEN",
    parsed.data.name,
    getClientIp(req)
  );

  return NextResponse.json({ ok: true, name: parsed.data.name, isLocked: parsed.data.isLocked });
}
