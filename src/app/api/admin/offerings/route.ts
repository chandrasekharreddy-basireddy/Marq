import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { fetchAllRows } from "@/lib/db/paged";

const offeringSchema = z.object({
  courseId: z.string().uuid(),
  semester: z.string().trim().min(3).max(40),
  sectionLabel: z.string().trim().min(1).max(40),
  sectionKind: z.enum(["theory", "lab", "elective"]),
  facultyEmail: z.string().trim().email().optional(),
  isCrossSchool: z.boolean().optional(),
});

/**
 * GET /api/admin/offerings — every offering with its course, instructors and
 * head counts. A Dean only sees offerings in their own school.
 */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["admin", "dean", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;
  const user = guard;

  const supabase = getSupabaseAdmin();
  if (user.role === "dean" && !user.schoolCode) {
    return jsonError("Your account has no school assigned. Ask an administrator.", 403);
  }
  const schoolFilter = user.role === "dean" ? user.schoolCode : null;

  let query = supabase
    .from("course_offerings")
    .select(
      "id, semester, section_label, section_kind, is_cross_school, faculty_user_id, created_at, courses!inner(id, code, title, school_code, credits, course_type), faculty:users!faculty_user_id(id, email, full_name)"
    )
    .order("semester", { ascending: false });

  if (schoolFilter) query = query.eq("courses.school_code", schoolFilter);

  const { data: offerings, error } = await query;
  if (error) return jsonError("Could not load offerings.", 500);

  // Both counts are aggregate reads over the whole institution. PostgREST caps a
  // response at 1000 rows and truncates silently (H-40), so an offering past the
  // cap reported 0 students and 0 published assessments on the admin screen.
  let enrolments: Array<{ id: string; offering_id: string }>;
  let assessments: Array<{ id: string; offering_id: string; status: string }>;
  try {
    [enrolments, assessments] = await Promise.all([
      fetchAllRows<{ id: string; offering_id: string }>((from, to) =>
        supabase.from("enrollments").select("id, offering_id").order("id").range(from, to)
      ),
      fetchAllRows<{ id: string; offering_id: string; status: string }>((from, to) =>
        supabase.from("assessments").select("id, offering_id, status").order("id").range(from, to)
      ),
    ]);
  } catch {
    return jsonError("Could not count students and assessments for these offerings.", 500);
  }

  const enrolmentCount = new Map<string, number>();
  for (const row of enrolments) {
    enrolmentCount.set(row.offering_id, (enrolmentCount.get(row.offering_id) ?? 0) + 1);
  }
  const publishedCount = new Map<string, number>();
  for (const row of assessments) {
    if (row.status === "published") publishedCount.set(row.offering_id, (publishedCount.get(row.offering_id) ?? 0) + 1);
  }

  return NextResponse.json({
    offerings: (offerings ?? []).map((row) => {
      const r = row as unknown as {
        id: string;
        semester: string;
        section_label: string;
        section_kind: string;
        is_cross_school: boolean;
        faculty_user_id: string | null;
        courses: { id: string; code: string; title: string; school_code: string; credits: number; course_type: string };
        faculty: { id: string; email: string; full_name: string } | null;
      };
      return {
        id: r.id,
        semester: r.semester,
        sectionLabel: r.section_label,
        sectionKind: r.section_kind,
        isCrossSchool: r.is_cross_school,
        course: r.courses,
        faculty: r.faculty,
        studentCount: enrolmentCount.get(r.id) ?? 0,
        publishedAssessments: publishedCount.get(r.id) ?? 0,
      };
    }),
  }, { headers: { "Cache-Control": "no-store, private" } });
}

/** POST /api/admin/offerings — create an offering and its owning instructor. */
export async function POST(req: NextRequest) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const body = await req.json().catch(() => null);
  const parsed = offeringSchema.safeParse(body);
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message || "Invalid offering details.");

  const supabase = getSupabaseAdmin();

  let facultyUserId: string | null = null;
  if (parsed.data.facultyEmail) {
    const email = parsed.data.facultyEmail.toLowerCase();
    const { data: facultyUser } = await supabase
      .from("users")
      .select("id, role, is_active")
      .eq("email", email)
      .maybeSingle();
    if (!facultyUser) {
      return jsonError(`No account exists for ${email} yet. They must sign up first.`);
    }
    if (!["faculty", "admin", "dean"].includes(facultyUser.role as string)) {
      return jsonError(`${email} is not a faculty account.`);
    }
    facultyUserId = facultyUser.id as string;
  }

  const { data, error } = await supabase
    .from("course_offerings")
    .insert({
      course_id: parsed.data.courseId,
      semester: parsed.data.semester,
      section_label: parsed.data.sectionLabel,
      section_kind: parsed.data.sectionKind,
      faculty_user_id: facultyUserId,
      is_cross_school: parsed.data.isCrossSchool ?? false,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") return jsonError("That course already has this section in this semester.", 409);
    return jsonError("Could not create the offering.", 500);
  }

  if (facultyUserId) {
    // The owner is recorded here and in course_offerings.faculty_user_id. This
    // insert used to have its error thrown away, leaving an offering whose staff
    // list showed no instructor while the instructor could still teach it. An
    // offering with no owner row is the defect, so roll the offering back.
    const { error: staffErr } = await supabase
      .from("offering_faculty")
      .insert({ offering_id: data.id, user_id: facultyUserId, role_in_offering: "owner" });
    if (staffErr) {
      await supabase.from("course_offerings").delete().eq("id", data.id);
      return jsonError("Could not attach the instructor, so the offering was not created. Try again.", 500);
    }
  }

  return NextResponse.json({ ok: true, offeringId: data.id }, { status: 201 });
}
