import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { ownerAssignment, removalClearsOwner } from "@/lib/auth/offeringStaff";

type Ctx = { params: Promise<{ id: string }> };

const addSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(["co_instructor", "owner"]).optional(),
});

/** GET — instructors and TAs attached to the offering. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "dean", "exam_cell", "faculty", "ta"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  const supabase = getSupabaseAdmin();

  const { data: offering } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id, courses!inner(school_code)")
    .eq("id", id)
    .maybeSingle();
  if (!offering) return jsonError("Offering not found.", 404);

  const schoolCode = (offering.courses as unknown as { school_code: string } | null)?.school_code ?? null;
  const access = await resolveOfferingAccess(
    guard.id,
    guard.role as never,
    { id: offering.id as string, faculty_user_id: offering.faculty_user_id as string | null, school_code: schoolCode },
    guard.schoolCode
  );
  if (!access.allowed) return jsonError("You are not assigned to this course offering.", 403);

  const [instructorsRes, tasRes] = await Promise.all([
    supabase
      .from("offering_faculty")
      .select("id, role_in_offering, users!offering_faculty_user_id_fkey(id, email, full_name, role)")
      .eq("offering_id", id),
    supabase
      .from("offering_tas")
      .select("id, users!offering_tas_ta_user_id_fkey(id, email, full_name, role)")
      .eq("offering_id", id),
  ]);
  if (instructorsRes.error || tasRes.error) {
    return jsonError("Could not load the staff for this offering.", 500);
  }
  const instructors = instructorsRes.data;
  const tas = tasRes.data;

  return NextResponse.json({
    instructors: (instructors ?? []).map((row) => {
      const r = row as unknown as {
        id: string;
        role_in_offering: string;
        users: { id: string; email: string; full_name: string; role: string };
      };
      return { id: r.id, roleInOffering: r.role_in_offering, user: r.users };
    }),
    tas: (tas ?? []).map((row) => {
      const r = row as unknown as { id: string; users: { id: string; email: string; full_name: string; role: string } };
      return { id: r.id, user: r.users };
    }),
  }, { headers: { "Cache-Control": "no-store, private" } });
}

/** POST — add a co-teacher by email (co-teaching, 2.3). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const parsed = addSchema.safeParse(body);
  if (!parsed.success) return jsonError("A valid email is required.");

  const supabase = getSupabaseAdmin();
  const email = parsed.data.email.toLowerCase();

  const { data: user } = await supabase
    .from("users")
    .select("id, role, full_name, email")
    .eq("email", email)
    .maybeSingle();

  if (!user) return jsonError(`${email} has no account yet. They must sign up first.`);
  if (!["faculty", "ta", "admin", "dean"].includes(user.role as string)) {
    return jsonError(`${email} is a ${user.role} account and cannot teach an offering.`);
  }

  if (user.role === "ta") {
    const { error } = await supabase
      .from("offering_tas")
      .upsert({ offering_id: id, ta_user_id: user.id, assigned_by: guard.id }, { onConflict: "offering_id,ta_user_id" });
    if (error) return jsonError("Could not assign TA: ", 500);
    return NextResponse.json({ ok: true, kind: "ta", user });
  }

  // `role: "owner"` names a new owner of the offering, so it has to move the
  // column as well as write the staff row — and take the previous owner's
  // `owner` row away, exactly as PATCH /api/admin/offerings/[id] does. Writing
  // only the row left two owners of record: the old one still first in every
  // access check through `faculty_user_id`, the new one granted co-teacher
  // rights behind a screen that called them the owner.
  const { data: offering, error: readErr } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return jsonError("Could not read the offering.", 500);
  if (!offering) return jsonError("Offering not found.", 404);

  const plan = ownerAssignment({
    requestedRole: parsed.data.role,
    currentOwnerId: offering.faculty_user_id as string | null,
    targetUserId: user.id,
  });

  if (plan.movesOwnerColumn) {
    const { error: ownerErr } = await supabase
      .from("course_offerings")
      .update({ faculty_user_id: user.id })
      .eq("id", id);
    if (ownerErr) return jsonError("Could not make that account the offering's owner.", 500);
  }

  const { error } = await supabase
    .from("offering_faculty")
    .upsert(
      {
        offering_id: id,
        user_id: user.id,
        role_in_offering: plan.roleInOffering,
        added_by: guard.id,
      },
      { onConflict: "offering_id,user_id" }
    );

  if (error) {
    return jsonError(
      plan.movesOwnerColumn
        ? "The offering's owner was changed, but its staff row could not be written. Retry."
        : "Could not assign that instructor. Retry.",
      500
    );
  }

  if (plan.detachPreviousOwnerId) {
    const { error: detachErr } = await supabase
      .from("offering_faculty")
      .delete()
      .eq("offering_id", id)
      .eq("user_id", plan.detachPreviousOwnerId);
    if (detachErr) {
      return jsonError("The offering was reassigned, but the previous owner is still attached. Retry.", 500);
    }
  }

  return NextResponse.json({ ok: true, kind: "instructor", user });
}

/** DELETE — remove an instructor or TA by ?userId=. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) return jsonError("userId is required.");

  const supabase = getSupabaseAdmin();

  const { data: offering, error: readErr } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return jsonError("Could not read the offering.", 500);
  if (!offering) return jsonError("Offering not found.", 404);

  const [facultyDel, taDel] = await Promise.all([
    supabase.from("offering_faculty").delete().eq("offering_id", id).eq("user_id", userId),
    supabase.from("offering_tas").delete().eq("offering_id", id).eq("ta_user_id", userId),
  ]);
  if (facultyDel.error || taDel.error) {
    return jsonError("Could not remove that assignment.", 500);
  }

  // Removing the owner from the staff list used to leave
  // course_offerings.faculty_user_id in place, so the screen showed an offering
  // with no instructors while the "removed" owner still held every right this
  // route was meant to take away. Clear the column with the row.
  const ownerCleared = removalClearsOwner({
    userId,
    currentOwnerId: offering.faculty_user_id as string | null,
  });
  if (ownerCleared) {
    const { error } = await supabase
      .from("course_offerings")
      .update({ faculty_user_id: null })
      .eq("id", id);
    if (error) {
      return jsonError("The staff row was removed, but the offering still names its owner. Retry.", 500);
    }
  }

  return NextResponse.json({ ok: true, ownerCleared });
}
