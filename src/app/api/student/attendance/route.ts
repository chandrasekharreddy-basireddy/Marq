import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { computeShortage, summariseAttendance, DEFAULT_ATTENDANCE_THRESHOLD } from "@/lib/academics/attendance";
import { resolveStudent } from "@/lib/academics/studentData";

/**
 * GET /api/student/attendance
 *
 * Turns the attendance sheets faculty upload into the numbers a student
 * actually cares about: percentage per course, and how many classes it takes
 * to get back above the threshold.
 */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ["student"]);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();
  const student = await resolveStudent(supabase, guard.id, guard.email);
  if (!student) return jsonError("No student profile is linked to this account.", 404);

  const { data, error } = await supabase
    .from("attendance_snapshots")
    .select(
      "classes_held, classes_attended, attendance_pct, threshold_pct, source_filename, updated_at, course_offerings!inner(id, semester, section_label, courses!inner(code, title))"
    )
    .eq("student_id", student.id);

  if (error) return jsonError("Could not load attendance.", 500);

  const courses = (data ?? []).map((raw) => {
    const row = raw as unknown as {
      classes_held: number | null;
      classes_attended: number | null;
      attendance_pct: number | null;
      threshold_pct: number | null;
      source_filename: string;
      updated_at: string;
      course_offerings: {
        id: string;
        semester: string;
        section_label: string;
        courses: { code: string; title: string };
      };
    };

    const threshold = Number(row.threshold_pct ?? DEFAULT_ATTENDANCE_THRESHOLD);
    const shortage = computeShortage(
      row.classes_held,
      row.classes_attended,
      row.attendance_pct === null ? null : Number(row.attendance_pct),
      threshold
    );

    return {
      offeringId: row.course_offerings.id,
      courseCode: row.course_offerings.courses.code,
      courseTitle: row.course_offerings.courses.title,
      semester: row.course_offerings.semester,
      sectionLabel: row.course_offerings.section_label,
      classesHeld: row.classes_held,
      classesAttended: row.classes_attended,
      pct: row.attendance_pct === null ? null : Number(row.attendance_pct),
      threshold,
      isShort: shortage.isShort,
      classesNeeded: shortage.classesNeeded,
      classesCanMiss: shortage.classesCanMiss,
      sourceFilename: row.source_filename,
      updatedAt: row.updated_at,
    };
  });

  return NextResponse.json(
    {
      courses: courses.sort((a, b) => a.courseCode.localeCompare(b.courseCode)),
      summary: summariseAttendance(
        courses.map((c) => ({
          classesHeld: c.classesHeld,
          classesAttended: c.classesAttended,
          pct: c.pct,
          thresholdPct: c.threshold,
        }))
      ),
    },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
