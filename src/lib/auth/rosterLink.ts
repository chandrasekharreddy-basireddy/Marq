import { getSupabaseAdmin } from "@/lib/db/supabase";

const PRN_PATTERN = /^[A-Z0-9_-]{3,40}$/;

/**
 * Links a *verified* account to its roster row, or creates one.
 *
 * Rules that came out of the audit:
 *  - only runs after the email has been proven with an OTP
 *  - the PRN is validated against a strict pattern and looked up with three
 *    separate `.eq()` calls, never interpolated into a PostgREST `.or()` filter
 *  - a row that already belongs to another account, or carries a different
 *    email, is left alone
 */
export async function linkOrCreateStudent(params: {
  userId: string;
  email: string;
  fullName: string;
  prn?: string | null;
  schoolCode: string | null;
}): Promise<{ linked: boolean; created: boolean }> {
  const supabase = getSupabaseAdmin();
  const { userId, email, fullName, schoolCode } = params;

  // Already linked?
  const { data: existing } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (existing) return { linked: true, created: false };

  const prn = params.prn?.trim().toUpperCase() ?? "";
  const validPrn = PRN_PATTERN.test(prn) ? prn : null;

  const finders: Array<[string, string]> = [];
  if (validPrn) {
    finders.push(["prn", validPrn], ["provisional_no", validPrn], ["application_no", validPrn]);
  }
  finders.push(["email", email]);

  for (const [column, value] of finders) {
    const { data: rows } = await supabase
      .from("students")
      .select("id, user_id, email")
      .eq(column, value)
      .limit(1);

    const row = rows?.[0];
    if (!row) continue;
    if (row.user_id && row.user_id !== userId) continue; // somebody else's record
    if (row.email && row.email.toLowerCase() !== email.toLowerCase()) continue;

    await supabase
      .from("students")
      .update({ user_id: userId, email: row.email ?? email })
      .eq("id", row.id);
    return { linked: true, created: false };
  }

  if (!schoolCode) return { linked: false, created: false };

  const { error } = await supabase.from("students").insert({
    user_id: userId,
    email,
    full_name: fullName,
    school_code: schoolCode,
    batch_year: new Date().getFullYear() + 4,
    prn: validPrn,
  });

  return { linked: !error, created: !error };
}
