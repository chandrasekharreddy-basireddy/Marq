/**
 * Role model.
 *
 * student    — sees only their own published marks
 * ta         — drafts marks for offerings they are assigned to
 * faculty    — full control of their offerings
 * hod        — read-only oversight of their own school, can freeze semesters
 * exam_cell  — read-only oversight of every school, roster import, staff list
 * admin      — everything
 */

export type Role = "student" | "ta" | "faculty" | "admin" | "dean" | "exam_cell";

export const ALL_ROLES: Role[] = ["student", "ta", "faculty", "admin", "dean", "exam_cell"];
export const STAFF_ROLES: Role[] = ["ta", "faculty", "admin", "dean", "exam_cell"];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ALL_ROLES as string[]).includes(value);
}

/** Can upload / edit marks for an offering they are attached to. */
export function isTeaching(role: Role): boolean {
  return role === "ta" || role === "faculty";
}

/** Read-only across the institution, plus the powers listed below. */
export function isOversight(role: Role): boolean {
  return role === "admin" || role === "dean" || role === "exam_cell";
}

/** Full administrative writes (courses, offerings, faculty assignment). */
export function canManageAcademics(role: Role): boolean {
  return role === "admin" || role === "exam_cell";
}

/** Staff allowlist and role changes. */
export function canManageStaff(role: Role): boolean {
  return role === "admin" || role === "exam_cell";
}

/** Semester freeze / archive. */
export function canFreezeSemester(role: Role): boolean {
  return role === "admin" || role === "dean" || role === "exam_cell";
}

/** Bulk roster import into an offering. */
export function canManageRoster(role: Role): boolean {
  return role === "admin" || role === "exam_cell";
}

/**
 * HODs only see their own school. Returns null when the role is not
 * school-scoped (i.e. sees everything).
 */
export function schoolScope(role: Role, schoolCode: string | null): string | null {
  if (role === "dean") return schoolCode;
  return null;
}

export function roleLabel(role: Role): string {
  switch (role) {
    case "ta":
      return "Teaching Assistant";
    case "faculty":
      return "Faculty";
    case "admin":
      return "Administrator";
    case "dean":
      return "Head of Department";
    case "exam_cell":
      return "Examination Cell";
    default:
      return "Student";
  }
}
