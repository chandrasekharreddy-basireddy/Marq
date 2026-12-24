import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { getClientIp, logSecurityEvent } from "@/lib/auth/session";
import { fetchAllRows } from "@/lib/db/paged";

const courseSchema = z.object({
  code: z.string().trim().min(2).max(20).toUpperCase(),
  title: z.string().trim().min(3).max(160),
  schoolCode: z.string().trim().min(2).max(10),
  credits: z.number().min(0.5).max(20),
  courseType: z.enum(["core", "lab", "elective_eta", "open_elective"]),
});

/** GET /api/admin/courses — every course, with how many offerings each has. */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["admin", "dean", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();
  const { data: courses, error } = await supabase
    .from("courses")
    .select("id, code, title, school_code, credits, course_type, created_at")
    .order("code");

  if (error) return jsonError("Could not load courses.", 500);

  // One row per offering, for the count beside each course. Read in windows: the
  // response is capped at 1000 rows (H-40) and a university passes that, which
  // made every course past the cap report 0 offerings.
  let offerings: Array<{ id: string; course_id: string }>;
  try {
    offerings = await fetchAllRows<{ id: string; course_id: string }>((from, to) =>
      supabase.from("course_offerings").select("id, course_id").order("id").range(from, to)
    );
  } catch {
    return jsonError("Could not count offerings for these courses.", 500);
  }

  const counts = new Map<string, number>();
  for (const row of offerings) {
    counts.set(row.course_id, (counts.get(row.course_id) ?? 0) + 1);
  }

  return NextResponse.json(
    { courses: (courses ?? []).map((c) => ({ ...c, offeringCount: counts.get(c.id as string) ?? 0 })) },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}

/** POST /api/admin/courses — create one course. */
export async function POST(req: NextRequest) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const body = await req.json().catch(() => null);
  const parsed = courseSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message || "Invalid course details.");
  }

  const supabase = getSupabaseAdmin();
  const { data: school, error: schoolErr } = await supabase
    .from("schools")
    .select("code")
    .ilike("code", parsed.data.schoolCode)
    .maybeSingle();
  if (schoolErr) return jsonError("Could not verify school code.", 500);
  if (!school) return jsonError(`Unknown school code '${parsed.data.schoolCode}'.`);

  const { data, error } = await supabase
    .from("courses")
    .insert({
      code: parsed.data.code,
      title: parsed.data.title,
      school_code: school.code,
      credits: parsed.data.credits,
      course_type: parsed.data.courseType,
    })
    .select("id, code, title, school_code, credits, course_type")
    .single();

  if (error) {
    if (error.code === "23505") return jsonError(`Course ${parsed.data.code} already exists.`, 409);
    return jsonError("Could not create the course.", 500);
  }

  await logSecurityEvent(guard.id, "COURSE_CREATED", parsed.data.code, getClientIp(req), {
    schoolCode: school.code,
  });

  return NextResponse.json({ ok: true, course: data }, { status: 201 });
}
