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

/** Every published mark the student has, grouped into courses. */
export async function loadStudentCourses(
  supabase: Supabase,
  studentId: string
): Promise<ResultCourse[]> {
  const { data, error } = await supabase
    .from("marks")
    .select(
      "score, attendance_status, assessments!inner(id, title, max_marks, weightage_pct, status, course_offerings!inner(id, semester, section_label, courses!inner(code, title, credits, course_type, school_code)))"
    )
    .eq("student_id", studentId)
    .eq("assessments.status", "published");

  if (error || !data) return [];

  const byOffering = new Map<string, ResultCourse>();
  for (const raw of data) {
    const row = raw as unknown as {
      score: number | null;
      attendance_status: ResultMark["attendanceStatus"];
      assessments: {
        id: string;
        title: string;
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
    const mark: ResultMark = {
      assessmentId: row.assessments.id,
      assessmentTitle: row.assessments.title,
      maxMarks: Number(row.assessments.max_marks),
      weightagePct: Number(row.assessments.weightage_pct),
      score: row.score === null ? null : Number(row.score),
      attendanceStatus: row.attendance_status,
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
