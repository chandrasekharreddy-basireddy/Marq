import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { getClientIp, logSecurityEvent } from "@/lib/auth/session";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { ownerAssignment, removalClearsOwner } from "@/lib/auth/offeringStaff";

type Ctx = { params: Promise<{ id: string }> };

const uuidSchema = z.string().uuid();

const addSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(["co_instructor", "owner"]).optional(),
});

/** GET — instructors and TAs attached to the offering. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "dean", "exam_cell", "faculty", "ta"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) return jsonError("Invalid offering id.");
  const supabase = getSupabaseAdmin();

  const { data: offering, error: readErr } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id, courses!inner(school_code)")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return jsonError("Could not read the offering.", 500);
  if (!offering) return jsonError("Offering not found.", 404);

  const schoolCode = (offering.courses as unknown as { school_code: string } | null)?.school_code ?? null;
  const access = await resolveOfferingAccess(
    guard.id,
    guard.role,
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

/** POST — add a co-teacher or TA by email (co-teaching, 2.3). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) return jsonError("Invalid offering id.");
  const body = await req.json().catch(() => null);
  const parsed = addSchema.safeParse(body);
  if (!parsed.success) return jsonError("A valid email is required.");

  const supabase = getSupabaseAdmin();
  const email = parsed.data.email.toLowerCase();

  const { data: user, error: userErr } = await supabase
    .from("users")
    .select("id, role, full_name, email, is_active")
    .eq("email", email)
    .maybeSingle();

  if (userErr) return jsonError("Could not look up account.", 500);
  if (!user) return jsonError(`${email} has no account yet. They must sign up first.`);
  if (!user.is_active) return jsonError(`${email} is deactivated and cannot teach an offering.`);
  if (!["faculty", "ta", "admin", "dean"].includes(user.role as string)) {
    return jsonError(`${email} is a ${user.role} account and cannot teach an offering.`);
  }

  const { data: offering, error: readErr } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return jsonError("Could not read the offering.", 500);
  if (!offering) return jsonError("Offering not found.", 404);

  if (user.role === "ta") {
    const { error } = await supabase
      .from("offering_tas")
      .upsert({ offering_id: id, ta_user_id: user.id, assigned_by: guard.id }, { onConflict: "offering_id,ta_user_id" });
    if (error) return jsonError("Could not assign TA.", 500);
    await logSecurityEvent(guard.id, "OFFERING_TA_ASSIGNED", id, getClientIp(req), { taUserId: user.id });
    return NextResponse.json({
      ok: true,
      kind: "ta",
      user: { id: user.id, role: user.role, full_name: user.full_name, email: user.email },
    });
  }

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

  await logSecurityEvent(guard.id, "OFFERING_FACULTY_ASSIGNED", id, getClientIp(req), {
    targetUserId: user.id,
    roleInOffering: plan.roleInOffering,
    detachedPreviousOwnerId: plan.detachPreviousOwnerId,
  });

  return NextResponse.json({
    ok: true,
    kind: "instructor",
    user: { id: user.id, role: user.role, full_name: user.full_name, email: user.email },
  });
}

/** DELETE — remove an instructor or TA by ?userId=. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) return jsonError("Invalid offering id.");
  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId || !uuidSchema.safeParse(userId).success) return jsonError("A valid userId is required.");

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

  await logSecurityEvent(guard.id, "OFFERING_STAFF_REMOVED", id, getClientIp(req), {
    removedUserId: userId,
    ownerCleared,
  });

  return NextResponse.json({ ok: true, ownerCleared });
}
