import { getSupabaseAdmin } from "@/lib/db/supabase";
import type { ResultCourse, ResultMark } from "@/lib/academics/results";
import type { CourseType } from "@/lib/academics/results";

type Supabase = ReturnType<typeof getSupabaseAdmin>;

export interface StudentIdentity {
  id: string;
  prn: string | null;
  provisionalNo: string | null;
  applicationNo: string | null;
  fullName: string;
  schoolCode: string;
  email: string | null;
}

/** Resolves the students row for the signed-in user (by user_id, then email). */
export async function resolveStudent(
  supabase: Supabase,
  userId: string,
  email: string
): Promise<StudentIdentity | null> {
  const { data: byUser } = await supabase
    .from("students")
    .select("id, prn, provisional_no, application_no, full_name, school_code, email")
    .eq("user_id", userId)
    .maybeSingle();

  const row =
    byUser ??
    (
      await supabase
        .from("students")
        .select("id, prn, provisional_no, application_no, full_name, school_code, email")
        .eq("email", email.toLowerCase())
        .is("user_id", null)
        .maybeSingle()
    ).data;

  if (!row) return null;
  return {
    id: row.id as string,
    prn: (row.prn as string) ?? null,
    provisionalNo: (row.provisional_no as string) ?? null,
    applicationNo: (row.application_no as string) ?? null,
    fullName: row.full_name as string,
    schoolCode: row.school_code as string,
    email: (row.email as string) ?? null,
  };
}

/**
 * The student's courses, with the *whole* assessment plan attached.
 *
 * Only published marks are exposed — an unpublished score is masked to `null`
 * and `pending` — but the unpublished assessments still carry their weight, so
 * a course with one published quiz is correctly "in progress", not complete.
 */
export async function loadStudentCourses(
  supabase: Supabase,
  studentId: string
): Promise<ResultCourse[]> {
  const { data, error } = await supabase
    .from("marks")
    .select(
      "score, attendance_status, assessments!inner(id, title, max_marks, weightage_pct, status, group_id, assessment_groups(name, weight_pct, best_of_n), course_offerings!inner(id, semester, section_label, courses!inner(code, title, credits, course_type, school_code)))"
    )
    .eq("student_id", studentId);

  if (error || !data) return [];

  const byOffering = new Map<string, ResultCourse>();
  for (const raw of data) {
    const row = raw as unknown as {
      score: number | null;
      attendance_status: ResultMark["attendanceStatus"];
      assessments: {
        id: string;
        title: string;
        status: string;
        group_id?: string | null;
        assessment_groups?: { name?: string; weight_pct?: number; best_of_n?: number | null } | null;
        max_marks: number;
        weightage_pct: number;
        course_offerings: {
          id: string;
          semester: string;
          section_label: string;
          courses: { code: string; title: string; credits: number; course_type: CourseType; school_code: string };
        };
      };
    };

    const offering = row.assessments.course_offerings;
    const course = offering.courses;
    const existing = byOffering.get(offering.id);
    const published = row.assessments.status === "published";
    const status: ResultMark["attendanceStatus"] = published ? row.attendance_status : "pending";
    const mark: ResultMark = {
      assessmentId: row.assessments.id,
      assessmentTitle: row.assessments.title,
      maxMarks: Number(row.assessments.max_marks),
      weightagePct: Number(row.assessments.weightage_pct),
      // Never let a draft score reach the client, but keep the weight so the
      // course cannot be called complete while marks are still outstanding.
      // A withheld score is masked for the same reason: this loader feeds
      // /api/student/summary and the transcript PDF as well as /marks, so
      // carrying the number here handed back what H-05 hid on /marks.
      score: published && status !== "withheld" && row.score !== null ? Number(row.score) : null,
      attendanceStatus: status,
      groupId: row.assessments.group_id ?? null,
      groupName: (row.assessments as { assessment_groups?: { name?: string } | null }).assessment_groups?.name ?? null,
      groupWeightPct:
        Number((row.assessments as { assessment_groups?: { weight_pct?: number } | null }).assessment_groups?.weight_pct ?? 0) || null,
      groupBestOf:
        (row.assessments as { assessment_groups?: { best_of_n?: number | null } | null }).assessment_groups?.best_of_n ?? null,
    };

    if (existing) {
      existing.marks.push(mark);
      continue;
    }
    byOffering.set(offering.id, {
      offeringId: offering.id,
      courseCode: course.code,
      courseTitle: course.title,
      credits: Number(course.credits),
      courseType: course.course_type,
      schoolCode: course.school_code,
      semester: offering.semester,
      sectionLabel: offering.section_label,
      marks: [mark],
    });
  }

  return Array.from(byOffering.values());
}
