import { getSupabaseAdmin } from "@/lib/db/supabase";
import { fetchAllRows } from "@/lib/db/paged";
import type { ResultCourse, ResultMark } from "@/lib/academics/results";
import type { CourseType } from "@/lib/academics/results";

type Supabase = ReturnType<typeof getSupabaseAdmin>;

export interface OfferingContext {
  id: string;
  semester: string;
  sectionLabel: string;
  sectionKind: string;
  facultyUserId: string | null;
  course: {
    id: string;
    code: string;
    title: string;
    schoolCode: string;
    credits: number;
    courseType: CourseType;
  };
}

export async function loadOffering(supabase: Supabase, offeringId: string): Promise<OfferingContext | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offeringId)) {
    return null;
  }
  const { data, error } = await supabase
    .from("course_offerings")
    .select(
      "id, semester, section_label, section_kind, faculty_user_id, courses!inner(id, code, title, school_code, credits, course_type)"
    )
    .eq("id", offeringId)
    .maybeSingle();

  if (error) throw new Error("Could not load offering.");
  if (!data) return null;

  return {
    id: data.id,
    semester: data.semester,
    sectionLabel: data.section_label,
    sectionKind: data.section_kind,
    facultyUserId: data.faculty_user_id,
    course: {
      id: data.courses.id,
      code: data.courses.code,
      title: data.courses.title,
      schoolCode: data.courses.school_code,
      credits: Number(data.courses.credits),
      courseType: data.courses.course_type as CourseType,
    },
  };
}

export interface RosterStudent {
  studentId: string;
  prn: string | null;
  provisionalNo: string | null;
  applicationNo: string | null;
  email: string | null;
  fullName: string;
  section: string | null;
}

export async function loadRoster(supabase: Supabase, offeringId: string): Promise<RosterStudent[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from("enrollments")
      .select(
        "id, students!inner(id, prn, provisional_no, application_no, email, full_name, theory_section, lab_section)"
      )
      .eq("offering_id", offeringId)
      .order("id")
      .range(from, to)
  );

  return rows
    .map((row) => {
      const s = row.students;
      return {
        studentId: s.id,
        prn: s.prn,
        provisionalNo: s.provisional_no,
        applicationNo: s.application_no,
        email: s.email,
        fullName: s.full_name,
        section: s.theory_section || s.lab_section,
      };
    })
    .sort((a, b) => (a.prn || a.fullName).localeCompare(b.prn || b.fullName));
}

export interface OfferingAssessment {
  id: string;
  title: string;
  maxMarks: number;
  weightagePct: number;
  status: "draft" | "published";
  workflowState: "draft" | "submitted" | "approved" | "published" | "rejected";
  submissionDeadline: string | null;
  publishedAt: string | null;
  recheckClosesAt: string | null;
  /** The plan group this assessment belongs to, when the offering has one. */
  groupId: string | null;
  groupName: string | null;
  /** The group's share of the course, entered once for the whole group. */
  groupWeightPct: number | null;
  /** How many of the group's assessments count (best-of-N). */
  groupBestOf: number | null;
}

export interface MarkCell {
  /** Primary key of the marks row — quick-edit needs the real UUID. */
  markId: string;
  assessmentId: string;
  studentId: string;
  score: number | null;
  attendanceStatus: ResultMark["attendanceStatus"];
}

export async function loadAssessments(supabase: Supabase, offeringId: string): Promise<OfferingAssessment[]> {
  const { data, error } = await supabase
    .from("assessments")
    .select(
      "id, title, max_marks, weightage_pct, status, workflow_state, submission_deadline, published_at, recheck_closes_at, created_at, group_id, assessment_groups(name, weight_pct, best_of_n)"
    )
    .eq("offering_id", offeringId)
    .order("created_at");
  if (error) throw new Error("Could not load assessments.");

  return (data ?? []).map((row) => {
    const group = row.assessment_groups;
    const groupWeight = group?.weight_pct === null || group?.weight_pct === undefined ? null : Number(group.weight_pct);
    return {
      id: row.id,
      title: row.title,
      maxMarks: Number(row.max_marks),
      weightagePct: Number(row.weightage_pct),
      status: row.status as "draft" | "published",
      workflowState: (row.workflow_state ?? "draft") as OfferingAssessment["workflowState"],
      submissionDeadline: row.submission_deadline ?? null,
      publishedAt: row.published_at ?? null,
      recheckClosesAt: row.recheck_closes_at ?? null,
      groupId: row.group_id ?? null,
      groupName: group?.name ?? null,
      groupWeightPct: groupWeight !== null && Number.isFinite(groupWeight) ? groupWeight : null,
      groupBestOf: group?.best_of_n ?? null,
    };
  });
}

/**
 * Every mark cell for these assessments.
 *
 * The chunking below only splits the assessment ids; it never bounded the row
 * count. One chunk is assessments × students, and PostgREST stops at 1000 rows
 * without an error — a 120-student course with ten assessments lost 200 cells,
 * and each lost cell read as "not graded". Paging with `.range()` is the only
 * way past the cap, so the read is ordered by the primary key and walked in
 * windows.
 */
export async function loadMarks(
  supabase: Supabase,
  assessmentIds: string[]
): Promise<MarkCell[]> {
  if (assessmentIds.length === 0) return [];
  const out: MarkCell[] = [];
  const CHUNK = 100;
  for (let i = 0; i < assessmentIds.length; i += CHUNK) {
    const slice = assessmentIds.slice(i, i + CHUNK);
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("marks")
        .select("id, assessment_id, student_id, score, attendance_status")
        .in("assessment_id", slice)
        .order("id")
        .range(from, to)
    );
    for (const row of rows) {
      out.push({
        markId: row.id,
        assessmentId: row.assessment_id,
        studentId: row.student_id,
        score: row.score === null ? null : Number(row.score),
        attendanceStatus: row.attendance_status as ResultMark["attendanceStatus"],
      });
    }
  }
  return out;
}

/** Builds the per-student ResultCourse that the results engine expects. */
export function buildResultCourses(
  offering: OfferingContext,
  students: RosterStudent[],
  assessments: OfferingAssessment[],
  marks: MarkCell[],
  options: { publishedOnly: boolean }
): Array<{ student: RosterStudent; course: ResultCourse }> {
  const included = options.publishedOnly ? assessments.filter((a) => a.status === "published") : assessments;
  const byStudent = new Map<string, MarkCell[]>();
  for (const mark of marks) {
    const list = byStudent.get(mark.studentId) ?? [];
    list.push(mark);
    byStudent.set(mark.studentId, list);
  }

  return students.map((student) => {
    const own = byStudent.get(student.studentId) ?? [];
    const resultMarks: ResultMark[] = included.map((assessment) => {
      const cell = own.find((m) => m.assessmentId === assessment.id);
      return {
        assessmentId: assessment.id,
        assessmentTitle: assessment.title,
        maxMarks: assessment.maxMarks,
        weightagePct: assessment.weightagePct,
        score: cell?.score ?? null,
        attendanceStatus: cell?.attendanceStatus ?? "pending",
        // Without these the engine never sees a plan and scores the course
        // flat, out of the raw maxima instead of the group weights.
        groupId: assessment.groupId,
        groupName: assessment.groupName,
        groupWeightPct: assessment.groupWeightPct,
        groupBestOf: assessment.groupBestOf,
      };
    });

    return {
      student,
      course: {
        offeringId: offering.id,
        courseCode: offering.course.code,
        courseTitle: offering.course.title,
        credits: offering.course.credits,
        courseType: offering.course.courseType,
        schoolCode: offering.course.schoolCode,
        semester: offering.semester,
        sectionLabel: offering.sectionLabel,
        marks: resultMarks,
      },
    };
  });
}
