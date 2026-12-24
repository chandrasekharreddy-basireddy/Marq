import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { checkRateLimit, getClientIp, logSecurityEvent } from "@/lib/auth/session";

const schema = z.object({
  prn: z.string().trim().min(3).max(40),
});

/**
 * POST /api/student/claim
 *
 * Attaches a signed-in student account to its roster row. Roster imports often
 * carry only a PRN and a name, so there is nothing to match on at signup — the
 * student claims the row here once, and only if it is still unclaimed.
 */
export async function POST(req: NextRequest) {
  const guard = await requireRoles(req, ["student"]);
  if (guard instanceof NextResponse) return guard;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return jsonError("Enter your PRN as printed on your ID card.");

  const value = parsed.data.prn.trim().toUpperCase();
  const supabase = getSupabaseAdmin();

  // Already linked? Nothing to do.
  const { data: mine } = await supabase
    .from("students")
    .select("id, prn")
    .eq("user_id", guard.id)
    .maybeSingle();
  if (mine) {
    return NextResponse.json(
      { error: "This account is already linked to a student record." },
      { status: 409 }
    );
  }

  if (!/^[A-Z0-9][A-Z0-9/_.-]{2,59}$/.test(value)) {
    return jsonError("That does not look like a PRN. Check the number on your ID card.");
  }

  if (!(await checkRateLimit(`claim:${guard.id}`, 5, 600))) {
    return jsonError("Too many attempts. Wait a few minutes and try again.", 429);
  }

  // Three parameterised lookups instead of interpolating into a PostgREST .or().
  interface RosterRow {
    id: string;
    prn: string | null;
    email: string | null;
    user_id: string | null;
    full_name: string;
    school_code: string | null;
  }
  let row: RosterRow | null = null;
  for (const column of ["prn", "provisional_no", "application_no"]) {
    const { data, error: findErr } = await supabase
      .from("students")
      .select("id, prn, email, user_id, full_name, school_code")
      .eq(column, value)
      .limit(1);
    if (findErr) return jsonError("Could not look up roster record.", 500);
    if (data?.[0]) {
      row = data[0] as RosterRow;
      break;
    }
  }
  if (!row) {
    return NextResponse.json(
      { error: "No roster entry matches that PRN. Check the number on your ID card, or ask the exam cell to import your record." },
      { status: 404 }
    );
  }

  if (row.user_id && row.user_id !== guard.id) {
    await logSecurityEvent(guard.id, "STUDENT_CLAIM_CONFLICT", `prn:${value}`, getClientIp(req));
    return NextResponse.json(
      { error: "That PRN is already linked to another account. Contact the exam cell." },
      { status: 409 }
    );
  }

  // A roster row with no email cannot be proven to belong to this account —
  // PRNs are sequential, so guessing one must not expose another student's marks.
  if (!row.email || row.email.toLowerCase() !== guard.email.toLowerCase()) {
    await logSecurityEvent(guard.id, "STUDENT_CLAIM_EMAIL_MISMATCH", `prn:${value}`, getClientIp(req));
    return NextResponse.json(
      { error: "That PRN is registered to a different email address. Contact the exam cell." },
      { status: 409 }
    );
  }

  const { data: updated, error } = await supabase
    .from("students")
    .update({ user_id: guard.id, email: row.email })
    .eq("id", row.id)
    .is("user_id", null)
    .select("id, prn, full_name, school_code")
    .maybeSingle();

  if (error) return jsonError("Could not link your record. Try again.", 500);
  if (!updated) {
    return NextResponse.json(
      { error: "That PRN was just linked to another account. Contact the exam cell." },
      { status: 409 }
    );
  }

  await logSecurityEvent(guard.id, "STUDENT_CLAIM_SUCCESS", `prn:${value}`, getClientIp(req));

  return NextResponse.json({ student: updated }, { headers: { "Cache-Control": "no-store, private" } });
}
