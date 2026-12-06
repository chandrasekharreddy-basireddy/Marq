import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { ownerToDetach } from "@/lib/auth/offeringStaff";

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
  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message || "Invalid update.");

  const supabase = getSupabaseAdmin();
  const update: Record<string, unknown> = {};
  if (parsed.data.sectionLabel) update.section_label = parsed.data.sectionLabel;
  if (parsed.data.sectionKind) update.section_kind = parsed.data.sectionKind;
  if (parsed.data.isCrossSchool !== undefined) update.is_cross_school = parsed.data.isCrossSchool;

  // The owner lives in two places: this column, which every access check reads
  // first, and an offering_faculty row with role `owner`. Read the current one
  // so the previous owner can be detached once the new one is in place.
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
      const { data: facultyUser } = await supabase
        .from("users")
        .select("id, role")
        .eq("email", email)
        .maybeSingle();
      if (!facultyUser) return jsonError(`No account exists for ${email} yet.`);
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
    // The owner's staff row is written after the column, so a failure here is
    // reported rather than leaving the column pointing at someone the staff list
    // does not show.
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

  // A reassignment used to stop at the column: the previous owner kept their
  // `owner` staff row, and resolveOfferingAccess grants every right that row
  // implies — marks, upload, publish — to a course they no longer teach.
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

  return NextResponse.json({ ok: true });
}

/** DELETE /api/admin/offerings/[id] — cascades to assessments, marks and enrolments. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  const supabase = getSupabaseAdmin();

  const { data: offering } = await supabase
    .from("course_offerings")
    .select("id, semester, courses!inner(code, title)")
    .eq("id", id)
    .maybeSingle();
  if (!offering) return jsonError("Offering not found.", 404);

  const { data: sem } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", (offering as { semester: string }).semester.trim())
    .maybeSingle();
  if (sem?.is_locked) {
    return NextResponse.json(
      { error: "This semester is frozen. Unfreeze it before deleting an offering." },
      { status: 423 }
    );
  }

  const { error } = await supabase.from("course_offerings").delete().eq("id", id);
  if (error) return jsonError("Could not delete offering: ", 500);

  return NextResponse.json({ ok: true });
}
