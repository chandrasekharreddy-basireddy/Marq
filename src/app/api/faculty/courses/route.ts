import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { DEMO_OFFERINGS, DEMO_RECHECKS } from "@/lib/demo/mockData";
import { offeringIdsForSchool, offeringIdsForUser } from "@/lib/auth/offeringAccess";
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

const OFFERING_SELECT =
  "id, semester, section_label, section_kind, faculty_user_id, courses!inner(code, title, school_code), assessments(id, title, max_marks, status, published_at, recheck_closes_at)" as const;

async function fetchOfferingsByIds(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  ids: string[]
): Promise<RawOffering[]> {
  const rows: RawOffering[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const slice = ids.slice(i, i + ID_CHUNK);
    const batch = await fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("course_offerings")
        .select(OFFERING_SELECT)
        .in("id", slice)
        .order("id")
        .range(from, to)
    );
    rows.push(...(batch as unknown as RawOffering[]));
  }
  return rows;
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

  // Admins and the exam cell see everything; a Dean sees only their own school (fail closed).
  if (isOversight(user.role)) {
    let rows: RawOffering[];
    try {
      if (user.role === "dean") {
        if (!user.schoolCode?.trim()) {
          return NextResponse.json(
            { offerings: [], scope: user.role },
            { headers: { "Cache-Control": "no-store, private" } }
          );
        }
        const schoolIds = await offeringIdsForSchool(user.schoolCode);
        if (schoolIds.length === 0) {
          return NextResponse.json(
            { offerings: [], scope: user.role },
            { headers: { "Cache-Control": "no-store, private" } }
          );
        }
        rows = await fetchOfferingsByIds(supabase, schoolIds);
      } else {
        const raw = await fetchAllRows<Record<string, unknown>>((from, to) =>
          supabase.from("course_offerings").select(OFFERING_SELECT).order("id").range(from, to)
        );
        rows = raw as unknown as RawOffering[];
      }
    } catch {
      return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });
    }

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
  let ids: string[] | null;
  try {
    ids = await offeringIdsForUser(user.id, user.role);
  } catch {
    return NextResponse.json({ error: "Could not load assigned offerings." }, { status: 500 });
  }
  if (!ids || ids.length === 0) {
    return NextResponse.json({ offerings: [] }, { headers: { "Cache-Control": "no-store, private" } });
  }

  let rows: RawOffering[];
  let counts: Map<string, number>;
  try {
    rows = await fetchOfferingsByIds(supabase, ids);
    counts = await enrolmentCounts(supabase, rows.map((o) => o.id));
  } catch {
    return NextResponse.json({ error: "Could not load course offerings." }, { status: 500 });
  }

  return NextResponse.json(
    { offerings: rows.map((o) => toOfferingRow(o, counts)) },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
