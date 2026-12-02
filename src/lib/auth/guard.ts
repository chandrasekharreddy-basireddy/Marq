import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, verifyCsrfOrigin, SessionUser } from "@/lib/auth/session";
import type { Role } from "@/lib/auth/permissions";

/**
 * Shared guard for API routes.
 *
 * Returns the signed-in user when the request passes, or the exact
 * NextResponse to return when it does not. Callers do:
 *   const guard = await requireRoles(req, ["admin"]);
 *   if (guard instanceof NextResponse) return guard;
 */
export async function requireRoles(
  req: NextRequest,
  roles: Role[],
  options: { csrf?: boolean } = {}
): Promise<SessionUser | NextResponse> {
  const needsCsrf = options.csrf ?? (req.method !== "GET" && req.method !== "HEAD");
  if (needsCsrf && !verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (!roles.includes(user.role as Role)) {
    return NextResponse.json({ error: "You do not have permission to do that." }, { status: 403 });
  }
  return user;
}

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** Semester freeze check shared by every write path. */
export async function semesterLocked(
  supabase: ReturnType<typeof import("@/lib/db/supabase").getSupabaseAdmin>,
  semesterName: string
): Promise<boolean> {
  const { data } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", semesterName.trim())
    .maybeSingle();
  return Boolean(data?.is_locked);
}
