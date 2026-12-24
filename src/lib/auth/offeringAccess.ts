import { getSupabaseAdmin } from "@/lib/db/supabase";
import { fetchAllRows } from "@/lib/db/paged";
import type { Role } from "@/lib/auth/permissions";

/**
 * One place that answers "may this user teach this offering?".
 *
 * The owning instructor lives on course_offerings.faculty_user_id; co-teachers
 * live in offering_faculty. Both grant the same rights, so every route that
 * used to compare against faculty_user_id now asks this helper instead.
 */
export interface OfferingAccess {
  allowed: boolean;
  isOwner: boolean;
  role: Role;
}

export async function resolveOfferingAccess(
  userId: string,
  role: Role,
  offering: { id: string; faculty_user_id: string | null; school_code?: string | null },
  viewerSchool?: string | null
): Promise<OfferingAccess> {
  if (role === "admin" || role === "exam_cell") {
    return { allowed: true, isOwner: false, role };
  }
  if (role === "dean") {
    // A Dean sees their own school only.
    //
    // This used to fall back to the viewer's own school when the caller did not
    // pass one, so `target === own` and every offering looked like the Dean's —
    // a Dean of one school could read another school's marks on every route
    // that called this helper without a school code (marks, analytics, export,
    // template). Fail closed instead: an offering whose school is unknown is
    // not evidence that it belongs to this Dean.
    const own = (viewerSchool ?? "").trim().toUpperCase();
    const target = (offering.school_code ?? "").trim().toUpperCase();
    const sameSchool = own !== "" && target !== "" && own === target;
    return { allowed: sameSchool, isOwner: false, role };
  }
  if (role !== "faculty" && role !== "ta") {
    return { allowed: false, isOwner: false, role };
  }
  if (offering.faculty_user_id === userId) {
    return { allowed: true, isOwner: true, role };
  }

  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("offering_faculty")
    .select("id, role_in_offering")
    .eq("offering_id", offering.id)
    .eq("user_id", userId)
    .maybeSingle();

  if (data) return { allowed: true, isOwner: false, role };

  if (role === "ta") {
    const { data: taAssign } = await supabase
      .from("offering_tas")
      .select("id")
      .eq("offering_id", offering.id)
      .eq("ta_user_id", userId)
      .maybeSingle();
    if (taAssign) return { allowed: true, isOwner: false, role };
  }

  return { allowed: false, isOwner: false, role };
}

/** Every offering in one school — a Dean's oversight scope. */
export async function offeringIdsForSchool(schoolCode: string): Promise<string[]> {
  const target = schoolCode.trim().toUpperCase();
  if (!target) return [];
  const supabase = getSupabaseAdmin();
  const raw = await fetchAllRows<Record<string, unknown>>((from, to) =>
    supabase
      .from("course_offerings")
      .select("id, courses!inner(school_code)")
      .order("id")
      .range(from, to)
  );
  const rows = raw as unknown as Array<{
    id: string;
    courses?: { school_code?: string | null } | null;
  }>;
  const ids: string[] = [];
  for (const row of rows) {
    const code = String(row.courses?.school_code ?? "").trim().toUpperCase();
    // School codes are stored in mixed case ('SoAI'), so compare case-folded —
    // the same rule resolveOfferingAccess uses for a Dean.
    if (code === target) ids.push(row.id);
  }
  return ids;
}

/** Every offering id a teaching user is attached to (owner, co-teacher or TA). */
export async function offeringIdsForUser(userId: string, role: Role): Promise<string[] | null> {
  if (role !== "faculty" && role !== "ta") return null;

  const supabase = getSupabaseAdmin();
  const [owned, coTaught, taRows] = await Promise.all([
    supabase.from("course_offerings").select("id").eq("faculty_user_id", userId),
    supabase.from("offering_faculty").select("offering_id").eq("user_id", userId),
    role === "ta"
      ? supabase.from("offering_tas").select("offering_id").eq("ta_user_id", userId)
      : Promise.resolve({ data: [] as Array<{ offering_id: string }>, error: null }),
  ]);

  if (owned.error || coTaught.error || taRows.error) {
    throw new Error("Could not resolve assigned offerings.");
  }

  const ids = new Set<string>();
  for (const row of owned.data ?? []) ids.add((row as { id: string }).id);
  for (const row of coTaught.data ?? []) ids.add((row as { offering_id: string }).offering_id);
  for (const row of (taRows as { data?: Array<{ offering_id: string }> }).data ?? []) {
    ids.add(row.offering_id);
  }
  return Array.from(ids);
}
