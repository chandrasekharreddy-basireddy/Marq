import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { getClientIp, logSecurityEvent } from "@/lib/auth/session";
import type { TablesUpdate } from "@/lib/db/database.types";
import { ownerToDetach } from "@/lib/auth/offeringStaff";

const uuidSchema = z.string().uuid();

const patchSchema = z.object({
  sectionLabel: z.string().trim().min(1).max(40).optional(),
  sectionKind: z.enum(["theory", "lab", "elective"]).optional(),
  facultyEmail: z.string().trim().email().nullable().optional(),
  isCrossSchool: z.boolean().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/offerings/[id] — reassign the instructor or relabel a section. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) return jsonError("Invalid offering id.");
  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message || "Invalid update.");

  const supabase = getSupabaseAdmin();
  const update: TablesUpdate<"course_offerings"> = {};
  if (parsed.data.sectionLabel) update.section_label = parsed.data.sectionLabel;
  if (parsed.data.sectionKind) update.section_kind = parsed.data.sectionKind;
  if (parsed.data.isCrossSchool !== undefined) update.is_cross_school = parsed.data.isCrossSchool;

  const { data: current, error: readErr } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return jsonError("Could not read the offering.", 500);
  if (!current) return jsonError("Offering not found.", 404);

  let nextOwnerId: string | null = current.faculty_user_id as string | null;

  if (parsed.data.facultyEmail !== undefined) {
    if (parsed.data.facultyEmail === null) {
      update.faculty_user_id = null;
      nextOwnerId = null;
    } else {
      const email = parsed.data.facultyEmail.toLowerCase();
      const { data: facultyUser, error: userErr } = await supabase
        .from("users")
        .select("id, role, is_active")
        .eq("email", email)
        .maybeSingle();
      if (userErr) return jsonError("Could not look up faculty account.", 500);
      if (!facultyUser) return jsonError(`No account exists for ${email} yet.`);
      if (!facultyUser.is_active) return jsonError(`${email} is deactivated and cannot own an offering.`);
      if (!["faculty", "admin", "dean"].includes(facultyUser.role as string)) {
        return jsonError(`${email} is not a faculty account.`);
      }
      update.faculty_user_id = facultyUser.id;
      nextOwnerId = facultyUser.id as string;
    }
  }

  if (Object.keys(update).length === 0) return jsonError("Nothing to update.");

  const { error } = await supabase.from("course_offerings").update(update).eq("id", id);
  if (error) return jsonError("Could not update offering.", 500);

  if (parsed.data.facultyEmail && nextOwnerId) {
    const { error: staffErr } = await supabase
      .from("offering_faculty")
      .upsert(
        { offering_id: id, user_id: nextOwnerId, role_in_offering: "owner" },
        { onConflict: "offering_id,user_id" }
      );
    if (staffErr) {
      return jsonError(
        "The offering's owner was changed, but its staff row could not be written. Retry.",
        500
      );
    }
  }

  const detach = ownerToDetach({
    currentOwnerId: current.faculty_user_id as string | null,
    nextOwnerId,
  });
  if (detach) {
    const { error: detachErr } = await supabase
      .from("offering_faculty")
      .delete()
      .eq("offering_id", id)
      .eq("user_id", detach);
    if (detachErr) {
      return jsonError(
        "The offering was reassigned, but the previous owner is still attached. Retry.",
        500
      );
    }
  }

  await logSecurityEvent(guard.id, "OFFERING_UPDATED", id, getClientIp(req), {
    previousOwnerId: current.faculty_user_id,
    nextOwnerId,
    sectionLabel: parsed.data.sectionLabel ?? null,
  });

  return NextResponse.json({ ok: true });
}

/** DELETE /api/admin/offerings/[id] — cascades to assessments, marks and enrolments. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) return jsonError("Invalid offering id.");
  const supabase = getSupabaseAdmin();

  const { data: offering, error: readErr } = await supabase
    .from("course_offerings")
    .select("id, semester, courses!inner(code, title)")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return jsonError("Could not read offering.", 500);
  if (!offering) return jsonError("Offering not found.", 404);

  const { data: sem, error: semErr } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", (offering as { semester: string }).semester.trim())
    .maybeSingle();
  if (semErr) return jsonError("Could not check semester lock status.", 500);
  if (sem?.is_locked) {
    return NextResponse.json(
      { error: "This semester is frozen. Unfreeze it before deleting an offering." },
      { status: 423 }
    );
  }

  const { error } = await supabase.from("course_offerings").delete().eq("id", id);
  if (error) return jsonError("Could not delete offering.", 500);

  await logSecurityEvent(guard.id, "OFFERING_DELETED", id, getClientIp(req), {
    semester: (offering as { semester: string }).semester,
  });

  return NextResponse.json({ ok: true });
}
