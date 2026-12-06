/**
 * Keeping an offering's owner in the two places that record it.
 *
 * `course_offerings.faculty_user_id` is the owner every access check reads
 * first; `offering_faculty` is the staff list the admin screen renders and the
 * second place `resolveOfferingAccess` looks. Different routes write each one,
 * and they used to drift apart in three ways:
 *
 * 1. `POST /api/admin/offerings` inserted the owner row with the error thrown
 *    away, so a failed insert left an offering whose instructor list is empty
 *    while the instructor could still teach it.
 * 2. `PATCH /api/admin/offerings/[id]` moved `faculty_user_id` to the new owner
 *    and left the previous owner's `offering_faculty` row in place — role
 *    `owner` — so the old instructor kept full marks, upload and publish access
 *    to a course they no longer teach.
 * 3. `DELETE /api/admin/offerings/[id]/faculty?userId=` removed the row but
 *    never touched `faculty_user_id`, so removing the owner emptied the staff
 *    list while their access survived: the screen said "no instructors" about a
 *    course that still had one.
 *
 * A fourth way was still open: `POST /api/admin/offerings/[id]/faculty` accepts
 * `role: "owner"` and wrote only the staff row. The offering then had two
 * owners — the old one, still named in `faculty_user_id` and therefore still
 * first in every access check, and the new one whose `owner` row the screen
 * rendered as if it granted the same thing. See `ownerAssignment`.
 *
 * The decisions live here so the routes cannot disagree again.
 */

/**
 * The previous owner to detach from `offering_faculty` when an offering is
 * reassigned. Null when there is no previous owner, or when the owner is not
 * changing (a section relabel must not touch the staff list).
 */
export function ownerToDetach(params: {
  currentOwnerId: string | null | undefined;
  nextOwnerId: string | null | undefined;
}): string | null {
  const current = params.currentOwnerId ?? null;
  const next = params.nextOwnerId ?? null;
  if (!current) return null;
  if (current === next) return null;
  return current;
}

/**
 * True when removing this user from the staff list must also clear
 * `course_offerings.faculty_user_id` — otherwise the removal is cosmetic and
 * the owner keeps every right the route was meant to take away.
 */
export function removalClearsOwner(params: {
  userId: string | null | undefined;
  currentOwnerId: string | null | undefined;
}): boolean {
  const userId = params.userId ?? "";
  const current = params.currentOwnerId ?? null;
  if (!userId || !current) return false;
  return userId === current;
}

/**
 * What adding someone to an offering's staff list must do, in both places.
 *
 * `role: "owner"` is a reassignment, not an extra row: the column has to move
 * with the row, and the previous owner's `owner` row has to go, or the offering
 * ends up with two owners of record and the previous one keeps the rights the
 * column grants. `co_instructor` (the default) touches nothing but the row.
 */
export function ownerAssignment(params: {
  requestedRole?: "owner" | "co_instructor" | null;
  currentOwnerId: string | null | undefined;
  targetUserId: string;
}): {
  roleInOffering: "owner" | "co_instructor";
  movesOwnerColumn: boolean;
  detachPreviousOwnerId: string | null;
} {
  const current = params.currentOwnerId ?? null;
  if (params.requestedRole !== "owner") {
    return { roleInOffering: "co_instructor", movesOwnerColumn: false, detachPreviousOwnerId: null };
  }
  return {
    roleInOffering: "owner",
    movesOwnerColumn: current !== params.targetUserId,
    detachPreviousOwnerId: ownerToDetach({ currentOwnerId: current, nextOwnerId: params.targetUserId }),
  };
}
