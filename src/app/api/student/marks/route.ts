import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { loadStudentCourses } from "@/lib/academics/studentData";
import { computeCourseResult, countedGroupMarkIds } from "@/lib/academics/results";
import { DEMO_MARKS, DEMO_RECHECKS, DEMO_USERS } from "@/lib/demo/mockData";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json(
      {
        student: DEMO_USERS.student,
        marks: DEMO_MARKS.filter((m) => m.status === "published"),
        rechecks: DEMO_RECHECKS,
      },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "student") {
    return NextResponse.json({ error: "Student access only." }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();
  const cols =
    "id, full_name, email, school_code, batch_year, application_no, provisional_no, prn, theory_section, lab_section, eta_group";

  // Safe parameterized lookup (no .or() string interpolation)
  let { data: student, error: studErr } = await supabase
    .from("students")
    .select(cols)
    .eq("user_id", user.id)
    .maybeSingle();

  if (studErr) {
    return NextResponse.json({ error: "Could not load student profile." }, { status: 500 });
  }

  if (!student) {
    const byEmail = await supabase
      .from("students")
      .select(cols)
      .eq("email", user.email.trim().toLowerCase())
      .is("user_id", null)
      .maybeSingle();
    if (byEmail.error) {
      return NextResponse.json({ error: "Could not load student profile." }, { status: 500 });
    }
    student = byEmail.data;
  }

  if (!student) {
    return NextResponse.json(
      { student: null, marks: [], rechecks: [] },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const { data: markRows, error } = await supabase
    .from("marks")
    .select(`
      id, score, attendance_status, remarks, updated_at,
      assessments!inner (
        id, title, component_type, max_marks, weightage_pct, status, published_at,
        group_id, assessment_groups ( name, weight_pct, best_of_n ),
        course_offerings!inner (
          id, semester, section_label, section_kind,
          courses!inner ( code, title, school_code )
        )
      )
    `)
    .eq("student_id", student.id)
    .eq("assessments.status", "published");

  if (error) {
    return NextResponse.json({ error: "Could not load marks." }, { status: 500 });
  }

  /**
   * Every mark now says what it is worth and whether it counted.
   *
   * Inside a group the best N marks count; the rest are still shown, marked as
   * not counted, because a student who sees 10/20 disappear without explanation
   * raises a ticket. Percentages are computed here so the browser never has to
   * guess at a maximum.
   */
  type GroupRow = { name: string; weight_pct: number; best_of_n: number | null };
  const enriched = (markRows ?? []).map((raw) => {
    const row = raw as unknown as {
      id: string;
      score: number | null;
      attendance_status: string;
      assessments: {
        id: string;
        title: string;
        max_marks: number;
        group_id: string | null;
        assessment_groups: GroupRow | null;
        course_offerings: { id: string };
      };
    };
    const a = row.assessments;
    const group = a.assessment_groups ?? null;
    const max = Number(a.max_marks) || 0;
    // A withheld mark is deliberately hidden from the student. Sending the score
    // (or a percentage computed from it) would give it straight back.
    const withheld = row.attendance_status === "withheld";
    const score = withheld || row.score === null ? null : Number(row.score);
    return {
      ...raw,
      score,
      markId: row.id,
      groupName: group?.name ?? null,
      groupWeightPct: group ? Number(group.weight_pct) : null,
      groupBestOf: group?.best_of_n ?? null,
      maxMarks: max,
      pct: score !== null && max > 0 ? Math.round((score / max) * 1000) / 10 : null,
      counted: !withheld, // corrected below, once the whole group is known
    };
  });

  // Within each group, mark the best N as counted — with the engine's own rule,
  // so the screen and the grade can never disagree about which mark counted.
  const groups = new Map<string, typeof enriched>();
  for (const m of enriched) {
    const key = (m as unknown as { assessments: { group_id: string | null } }).assessments.group_id;
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(m);
    groups.set(key, list);
  }
  for (const [, list] of groups) {
    // Only present/absent marks are graded: an exempt or withheld one never
    // takes a slot, and a pending one has no score to rank yet.
    const counted = countedGroupMarkIds(
      list.map((m) => ({
        id: m.markId,
        pct: m.pct,
        attendanceStatus: String(m.attendance_status),
      })),
      list[0].groupBestOf
    );
    for (const m of list) {
      (m as unknown as { counted: boolean }).counted = counted.has(m.markId);
    }
  }

  const { data: rechecks } = await supabase
    .from("recheck_tickets")
    .select(
      "id, mark_id, reason, status, faculty_response, created_at, marks!inner(id, assessments!inner(title, course_offerings!inner(courses!inner(code, title))))"
    )
    .eq("student_id", student.id)
    .order("created_at", { ascending: false });

  // The UI works in camelCase; send it shaped rather than raw snake_case joins.
  const mappedRechecks = (rechecks ?? []).map((raw) => {
    const row = raw as unknown as {
      id: string;
      mark_id: string;
      reason: string;
      status: string;
      faculty_response: string | null;
      created_at: string;
      marks?: {
        id: string;
        assessments?: {
          title?: string;
          course_offerings?: { courses?: { code?: string; title?: string } };
        };
      };
    };
    const assessment = row.marks?.assessments;
    return {
      id: row.id,
      markId: row.mark_id,
      reason: row.reason,
      status: row.status,
      facultyResponse: row.faculty_response,
      createdAt: row.created_at,
      courseCode: assessment?.course_offerings?.courses?.code ?? "",
      courseTitle: assessment?.course_offerings?.courses?.title ?? "",
      assessmentTitle: assessment?.title ?? "",
    };
  });

  // The course summary comes from the same engine the transcript uses, so the
  // dashboard and the PDF can never disagree about a percentage.
  let courses: Array<Record<string, unknown>> = [];
  try {
    const resultCourses = await loadStudentCourses(supabase, student.id);
    courses = resultCourses.map((course) => {
      const result = computeCourseResult(course);
      return {
        offeringId: course.offeringId,
        courseCode: course.courseCode,
        courseTitle: course.courseTitle,
        credits: course.credits,
        semester: course.semester,
        sectionLabel: course.sectionLabel,
        pct: result.pct,
        assessedWeightPct: result.assessedWeightPct,
        grade: result.grade,
        isComplete: result.isComplete,
      };
    });
  } catch {
    courses = [];
  }

  return NextResponse.json(
    { student, marks: enriched, courses, rechecks: mappedRechecks },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
