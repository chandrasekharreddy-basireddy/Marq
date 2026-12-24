import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin } from "@/lib/db/supabase";

export const dynamic = "force-dynamic";

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("school"),
    code: z.string().trim().min(2).max(12),
    name: z.string().trim().min(3).max(120),
    emailSubdomain: z.string().trim().min(2).max(80),
  }),
  z.object({
    kind: z.literal("department"),
    schoolCode: z.string().trim().min(2).max(12),
    code: z.string().trim().min(2).max(12),
    name: z.string().trim().min(3).max(120),
  }),
  z.object({
    kind: z.literal("section"),
    departmentId: z.string().uuid(),
    label: z.string().trim().min(1).max(20),
    strength: z.number().int().min(0).max(500).nullable().optional(),
  }),
]);

/**
 * Institution setup: schools, departments and sections.
 *
 * Admin-only, and the only place these tables are written. Everything the portal
 * needs to describe a university is creatable here, so a fresh installation can
 * be built up without touching SQL.
 */
export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (user.role !== "admin") {
    return NextResponse.json({ error: "Only an administrator can change the institution structure." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const field = String(first?.path?.[0] ?? "details");
    return NextResponse.json(
      { error: `Check the ${field}: ${first?.message ?? "invalid value"}.` },
      { status: 400 }
    );
  }

  const supabase = getSupabaseAdmin();
  const input = parsed.data;

  if (input.kind === "school") {
    // Accept "sol", "@sol", or the full "@sol.saiuniversity.edu.in" — people
    // paste the address they actually use, and a domain is not a subdomain.
    const subdomain = input.emailSubdomain
      .replace(/^@/, "")
      .split("@")
      .pop()!
      .split(".")[0]
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,19}$/.test(subdomain)) {
      return NextResponse.json(
        { error: "The email subdomain should look like \"sol\" (from @sol.saiuniversity.edu.in)." },
        { status: 400 }
      );
    }
    const { error } = await supabase.from("schools").insert({
      code: input.code.toUpperCase(),
      name: input.name,
      email_subdomain: subdomain,
    });
    if (error) {
      return NextResponse.json(
        { error: error.code === "23505" ? "A school with that code already exists." : "Could not create the school." },
        { status: error.code === "23505" ? 409 : 500 }
      );
    }
    return NextResponse.json({ ok: true, kind: "school", code: input.code.toUpperCase() });
  }

  if (input.kind === "department") {
    const { data, error } = await supabase
      .from("departments")
      .insert({
        school_code: input.schoolCode.toUpperCase(),
        code: input.code.toUpperCase(),
        name: input.name,
      })
      .select("id")
      .single();
    if (error) {
      return NextResponse.json(
        { error: error.code === "23505" ? "That department code is taken in this school." : "Could not create the department." },
        { status: error.code === "23505" ? 409 : 500 }
      );
    }
    return NextResponse.json({ ok: true, kind: "department", id: data?.id });
  }

  const { data, error } = await supabase
    .from("sections")
    .insert({
      department_id: input.departmentId,
      label: input.label,
      name: `${input.label}`,
      strength: input.strength ?? null,
    })
    .select("id")
    .single();
  if (error) {
    return NextResponse.json(
      { error: error.code === "23505" ? "That section already exists in this department." : "Could not create the section." },
      { status: error.code === "23505" ? 409 : 500 }
    );
  }
  return NextResponse.json({ ok: true, kind: "section", id: data?.id });
}

/** Everything the setup console renders, in one call. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!["admin", "dean", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Oversight access required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  const [
    { data: schools, error: schoolsErr },
    { data: departments, error: deptErr },
    { data: sections, error: secErr },
    { data: semesters, error: semErr },
  ] = await Promise.all([
    supabase.from("schools").select("code, name, email_subdomain").order("code"),
    supabase.from("departments").select("id, school_code, code, name").order("code"),
    supabase.from("sections").select("id, department_id, label, strength").order("label"),
    supabase.from("semesters").select("name, is_locked").order("name"),
  ]);
  if (schoolsErr || deptErr || secErr || semErr) {
    return NextResponse.json({ error: "Could not load institution structure." }, { status: 500 });
  }

  return NextResponse.json(
    {
      schools: schools ?? [],
      departments: departments ?? [],
      sections: sections ?? [],
      semesters: semesters ?? [],
    },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}

/** Remove a structure row. Children go with it (ON DELETE CASCADE). */
export async function DELETE(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (user.role !== "admin") {
    return NextResponse.json({ error: "Only an administrator can remove structure." }, { status: 403 });
  }

  const kind = req.nextUrl.searchParams.get("kind");
  const id = (req.nextUrl.searchParams.get("id") ?? "").trim();
  const supabase = getSupabaseAdmin();

  let delError: { message?: string } | null = null;
  let target = id;
  if (kind === "school") {
    if (!id || id.length > 16) {
      return NextResponse.json({ error: "Valid school code required." }, { status: 400 });
    }
    target = id.toUpperCase();
    const { error } = await supabase.from("schools").delete().eq("code", target);
    delError = error;
  } else if (kind === "department") {
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Valid department id required." }, { status: 400 });
    }
    const { error } = await supabase.from("departments").delete().eq("id", id);
    delError = error;
  } else if (kind === "section") {
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Valid section id required." }, { status: 400 });
    }
    const { error } = await supabase.from("sections").delete().eq("id", id);
    delError = error;
  } else {
    return NextResponse.json({ error: "Unknown structure kind." }, { status: 400 });
  }

  if (delError) {
    return NextResponse.json({ error: `Could not remove ${kind}.` }, { status: 500 });
  }

  await logSecurityEvent(user.id, "STRUCTURE_DELETED", `${kind}:${target}`, getClientIp(req), {
    kind,
    target,
  });

  return NextResponse.json({ ok: true });
}
