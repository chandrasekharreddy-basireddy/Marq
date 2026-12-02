import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, getClientIp, getSessionUser, logSecurityEvent, revokeAllUserSessions, verifyCsrfOrigin } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/db/supabase";

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (!isDemoMode()) {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    }
    await revokeAllUserSessions(user.id);
    await logSecurityEvent(user.id, "AUTH_LOGOUT_ALL_DEVICES", user.email, getClientIp(req));
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
