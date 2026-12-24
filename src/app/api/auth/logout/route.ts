import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, revokeCurrentSession, verifyCsrfOrigin } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/db/supabase";

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (!isDemoMode()) {
    try {
      await revokeCurrentSession();
    } catch (err) {
      console.error("[logout] revokeCurrentSession failed:", err);
    }
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
