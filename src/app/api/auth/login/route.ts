import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { verifyPassword } from "@/lib/auth/crypto";
import { checkRateLimit, createSessionCookie, getClientIp, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const loginSchema = z.object({
  email: z.string().min(5).max(254),
  password: z.string().min(1).max(128),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ error: "Use the Demo Mode role switcher in the top bar." }, { status: 400 });
  }

  const ip = getClientIp(req);
  if (!(await checkRateLimit(`login:ip:${ip}`, 20, 900))) {
    return NextResponse.json({ error: "Too many login attempts from this network. Try again in 15 minutes." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  const supabase = getSupabaseAdmin();
  const { data: user, error: userErr } = await supabase
    .from("users")
    .select("id, email, full_name, role, school_code, password_hash, email_verified, is_active, failed_login_attempts, locked_until")
    .eq("email", email)
    .maybeSingle();

  if (userErr) {
    return NextResponse.json({ error: "Sign-in is temporarily unavailable. Please try again." }, { status: 500 });
  }

  if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    return NextResponse.json(
      { error: "Account temporarily locked after repeated failed attempts. Try again in 15 minutes or reset your password." },
      { status: 423 }
    );
  }

  // Always run scrypt verification to prevent timing-based email enumeration
  const passwordOk = await verifyPassword(parsed.data.password, user?.password_hash ?? null);

  if (!user || !passwordOk) {
    if (user) {
      const nextFails = (user.failed_login_attempts ?? 0) + 1;
      const lockedUntil =
        nextFails >= MAX_FAILED_ATTEMPTS
          ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString()
          : null;
      await supabase
        .from("users")
        .update({ failed_login_attempts: nextFails, locked_until: lockedUntil })
        .eq("id", user.id)
        .eq("failed_login_attempts", user.failed_login_attempts ?? 0);
      await logSecurityEvent(user.id, "AUTH_LOGIN_FAILED", email, ip, { attempts: nextFails });
    }
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }

  if (!user.email_verified) {
    return NextResponse.json(
      { error: "Please verify your Sai University email first using the 6-digit code sent to your inbox.", requiresVerification: true },
      { status: 403 }
    );
  }

  if (!user.is_active) {
    return NextResponse.json({ error: "This account has been deactivated by the administrator." }, { status: 403 });
  }

  await supabase
    .from("users")
    .update({
      failed_login_attempts: 0,
      locked_until: null,
      last_login_at: new Date().toISOString(),
    })
    .eq("id", user.id);

  const res = NextResponse.json(
    {
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        schoolCode: user.school_code,
      },
    },
    { headers: { "Cache-Control": "no-store, private" } }
  );
  await createSessionCookie(res, user.id, req);
  await logSecurityEvent(user.id, "AUTH_LOGIN_SUCCESS", email, ip);
  return res;
}
