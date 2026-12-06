import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_OFFERINGS, DEMO_RECHECKS } from "@/lib/demo/mockData";
import { offeringIdsForUser } from "@/lib/auth/offeringAccess";
import { isOversight } from "@/lib/auth/permissions";
import { fetchAllRows } from "@/lib/db/paged";

export const dynamic = "force-dynamic";

/**
 * The shape the portal reads. Admin, dean and exam_cell used to get the raw
 * PostgREST rows back — snake_case, no counts — so the oversight screens
 * printed "undefined students" and the publish button had nothing to read.
 * Every role now goes through this one mapper.
 */
type OfferingRow = {
  id: string;
  semester: string;
  sectionLabel: string;
  sectionKind: string;
  courseCode: string;
  title: string;
  schoolCode: string;
  enrolledCount: number;
  publishedCount: number;
  draftCount: number;
  assessments: Array<{ id: string; status: string }>;
};

type RawOffering = {
  id: string;
  semester: string;
  section_label: string;
  section_kind: string;
  courses: { code: string; title: string; school_code: string } | null;
  assessments: Array<{ id: string; status: string }> | null;
};

/** How many ids go into one `.in(...)` filter — 400 UUIDs is a 15 KB URL. */
const ID_CHUNK = 100;

function toOfferingRow(row: RawOffering, counts: Map<string, number>): OfferingRow {
  const assessments = row.assessments ?? [];
  return {
    id: row.id,
    semester: row.semester,
    sectionLabel: row.section_label,
    sectionKind: row.section_kind,
    courseCode: row.courses?.code ?? "—",
    title: row.courses?.title ?? "—",
    schoolCode: row.courses?.school_code ?? "",
    enrolledCount: counts.get(row.id) ?? 0,
    publishedCount: assessments.filter((a) => a.status === "published").length,
    draftCount: assessments.filter((a) => a.status === "draft").length,
    assessments,
  };
}

async function enrolmentCounts(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  offeringIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (offeringIds.length === 0) return counts;
  // PostgREST caps a response at 1000 rows and truncates silently (H-40). An
  // oversight caller asks for every enrolment in the university, so `enrolledCount`
  // came back short — and zero — for every offering past the cap: the very
  // "undefined students" this mapper was written to fix. Page each id chunk.
  for (let i = 0; i < offeringIds.length; i += ID_CHUNK) {
    const slice = offeringIds.slice(i, i + ID_CHUNK);
    const rows = await fetchAllRows<{ id: string; offering_id: string }>((from, to) =>
      supabase
        .from("enrollments")
        .select("id, offering_id")
        .in("offering_id", slice)
        .order("id")
        .range(from, to)
    );
    for (const row of rows) {
      counts.set(row.offering_id, (counts.get(row.offering_id) ?? 0) + 1);
    }
  }
  return counts;
}

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json({ offerings: DEMO_OFFERINGS, rechecks: DEMO_RECHECKS });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (!["faculty", "admin", "ta", "dean", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Staff access required." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  const baseSelect =
    "id, semester, section_label, section_kind, faculty_user_id, courses(code, title, school_code), assessments(id, title, max_marks, status, published_at, recheck_closes_at)";

  // Admins and the exam cell see everything; a Dean sees their school.
  if (isOversight(user.role)) {
    let query = supabase.from("course_offerings").select(baseSelect);
    if (user.role === "dean" && user.schoolCode) {
      query = query.eq("courses.school_code", user.schoolCode);
    }
    const { data, error } = await query;
    if (error) return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });
    const rows = (data ?? []) as unknown as RawOffering[];
    let counts: Map<string, number>;
    try {
      counts = await enrolmentCounts(supabase, rows.map((o) => o.id));
    } catch {
      return NextResponse.json({ error: "Could not count enrolments." }, { status: 500 });
    }
    return NextResponse.json(
      { offerings: rows.map((o) => toOfferingRow(o, counts)), scope: user.role },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  // Faculty and TAs: owner, co-teacher and TA assignments all count.
  const ids = await offeringIdsForUser(user.id, user.role as never);
  if (!ids || ids.length === 0) {
    return NextResponse.json({ offerings: [] }, { headers: { "Cache-Control": "no-store, private" } });
  }

  const { data, error } = await supabase.from("course_offerings").select(baseSelect).in("id", ids);
  if (error) return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });

  const rows = (data ?? []) as unknown as RawOffering[];
  let counts: Map<string, number>;
  try {
    counts = await enrolmentCounts(supabase, rows.map((o) => o.id));
  } catch {
    return NextResponse.json({ error: "Could not count enrolments." }, { status: 500 });
  }

  return NextResponse.json(
    { offerings: rows.map((o) => toOfferingRow(o, counts)) },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
