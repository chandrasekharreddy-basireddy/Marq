import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";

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

  if (parsed.data.facultyEmail !== undefined) {
    if (parsed.data.facultyEmail === null) {
      update.faculty_user_id = null;
    } else {
      const email = parsed.data.facultyEmail.toLowerCase();
      const { data: facultyUser } = await supabase
        .from("users")
        .select("id, role")
        .eq("email", email)
        .maybeSingle();
      if (!facultyUser) return jsonError(`No account exists for ${email} yet.`);
      if (!["faculty", "admin", "hod"].includes(facultyUser.role as string)) {
        return jsonError(`${email} is not a faculty account.`);
      }
      update.faculty_user_id = facultyUser.id;

      await supabase
        .from("offering_faculty")
        .upsert(
          { offering_id: id, user_id: facultyUser.id, role_in_offering: "owner" },
          { onConflict: "offering_id,user_id" }
        );
    }
  }

  if (Object.keys(update).length === 0) return jsonError("Nothing to update.");

  const { error } = await supabase.from("course_offerings").update(update).eq("id", id);
  if (error) return jsonError(`Could not update offering: ${error.message}`, 500);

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
    .eq("name", (offering as { semester: string }).semester)
    .maybeSingle();
  if (sem?.is_locked) {
    return NextResponse.json(
      { error: "This semester is frozen. Unfreeze it before deleting an offering." },
      { status: 423 }
    );
  }

  const { error } = await supabase.from("course_offerings").delete().eq("id", id);
  if (error) return jsonError(`Could not delete offering: ${error.message}`, 500);

  return NextResponse.json({ ok: true });
}
