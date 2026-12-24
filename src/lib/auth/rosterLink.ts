import { getSupabaseAdmin } from "@/lib/db/supabase";

const PRN_PATTERN = /^[A-Z0-9][A-Z0-9/_.-]{2,59}$/;

/**
 * Links a *verified* account to its roster row, or creates one.
 *
 * Rules that came out of the audit:
 *  - only runs after the email has been proven with an OTP
 *  - the PRN is validated against a strict pattern and looked up with three
 *    separate `.eq()` calls, never interpolated into a PostgREST `.or()` filter
 *  - a row that already belongs to another account, carries a different email,
 *    or already has a pending claim is left alone
 */
export async function linkOrCreateStudent(params: {
  userId: string;
  email: string;
  fullName: string;
  prn?: string | null;
  schoolCode: string | null;
}): Promise<{ linked: boolean; created: boolean; pendingClaims: number }> {
  const supabase = getSupabaseAdmin();
  const { userId, fullName, schoolCode } = params;
  const email = params.email.trim().toLowerCase();

  // Already linked?
  const { data: existing, error: existingErr } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingErr) throw new Error("Could not check existing student link.");
  if (existing) return { linked: true, created: false, pendingClaims: 0 };

  const prn = params.prn?.trim().toUpperCase() ?? "";
  let pendingClaims = 0;
  const validPrn = PRN_PATTERN.test(prn) ? prn : null;

  const finders: Array<[string, string]> = [];
  if (validPrn) {
    finders.push(["prn", validPrn], ["provisional_no", validPrn], ["application_no", validPrn]);
  }
  finders.push(["email", email]);

  for (const [column, value] of finders) {
    const { data: rows, error: findErr } = await supabase
      .from("students")
      .select("id, user_id, email, claimed_pending_email")
      .eq(column, value)
      .limit(1);
    if (findErr) continue;

    const row = rows?.[0];
    if (!row) continue;
    if (row.user_id && row.user_id !== userId) continue; // somebody else's record
    // A row with no email cannot be proven to belong to this account: PRNs are
    // sequential, so guessing one must not hand over another student's marks
    // or overwrite an earlier pending claim.
    if (!row.email) {
      if (!row.claimed_pending_email) {
        const { data: marked, error: markErr } = await supabase
          .from("students")
          .update({ claimed_pending_email: email })
          .eq("id", row.id)
          .is("claimed_pending_email", null)
          .is("user_id", null)
          .select("id");
        if (!markErr && marked && marked.length > 0) pendingClaims++;
      }
      continue;
    }
    if (row.email.toLowerCase() !== email) continue;

    const { data: linked, error: linkErr } = await supabase
      .from("students")
      .update({ user_id: userId, email: row.email })
      .eq("id", row.id)
      .is("user_id", null)
      .select("id");
    if (linkErr || !linked || linked.length === 0) {
      return { linked: false, created: false, pendingClaims };
    }
    return { linked: true, created: false, pendingClaims };
  }

  if (!schoolCode) return { linked: false, created: false, pendingClaims };

  const { error } = await supabase.from("students").insert({
    user_id: userId,
    email,
    full_name: fullName,
    school_code: schoolCode,
    batch_year: new Date().getFullYear() + 4,
    prn: validPrn,
  });

  return { linked: !error, created: !error, pendingClaims };
}
