import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";

type Ctx = { params: Promise<{ id: string }> };

const addSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(["co_instructor", "owner"]).optional(),
});

/** GET — instructors and TAs attached to the offering. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "hod", "exam_cell", "faculty", "ta"]);
  if (guard instanceof NextResponse) return guard;

  const { id } = await ctx.params;
  const supabase = getSupabaseAdmin();

  const [{ data: instructors }, { data: tas }] = await Promise.all([
    supabase
      .from("offering_faculty")
      .select("id, role_in_offering, users!offering_faculty_user_id_fkey(id, email, full_name, role)")
      .eq("offering_id", id),
    supabase
      .from("offering_tas")
      .select("id, users!offering_faculty_user_id_fkey(id, email, full_name, role)")
      .eq("offering_id", id),
  ]);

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
  });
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
  if (!["faculty", "ta", "admin", "hod"].includes(user.role as string)) {
    return jsonError(`${email} is a ${user.role} account and cannot teach an offering.`);
  }

  if (user.role === "ta") {
    const { error } = await supabase
      .from("offering_tas")
      .upsert({ offering_id: id, ta_user_id: user.id, assigned_by: guard.id }, { onConflict: "offering_id,ta_user_id" });
    if (error) return jsonError(`Could not assign TA: ${error.message}`, 500);
    return NextResponse.json({ ok: true, kind: "ta", user });
  }

  const { error } = await supabase
    .from("offering_faculty")
    .upsert(
      {
        offering_id: id,
        user_id: user.id,
        role_in_offering: parsed.data.role ?? "co_instructor",
        added_by: guard.id,
      },
      { onConflict: "offering_id,user_id" }
    );

  if (error) return jsonError(`Could not assign instructor: ${error.message}`, 500);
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
  await supabase.from("offering_faculty").delete().eq("offering_id", id).eq("user_id", userId);
  await supabase.from("offering_tas").delete().eq("offering_id", id).eq("ta_user_id", userId);

  return NextResponse.json({ ok: true });
}
