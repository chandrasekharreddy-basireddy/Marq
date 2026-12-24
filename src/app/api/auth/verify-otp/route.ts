import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { hashSecretToken } from "@/lib/auth/crypto";
import { checkRateLimit, createSessionCookie, getClientIp, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { linkOrCreateStudent } from "@/lib/auth/rosterLink";

const verifySchema = z.object({
  email: z.string().min(5).max(254),
  otp: z.string().regex(/^\d{6}$/, "Code must be 6 digits."),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ error: "Live OTP verification is disabled in Demo Mode." }, { status: 400 });
  }

  const ip = getClientIp(req);
  if (!(await checkRateLimit(`verify:ip:${ip}`, 15, 600))) {
    return NextResponse.json({ error: "Too many verification attempts. Please try again later." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email and 6-digit verification code." }, { status: 400 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  const otpHash = hashSecretToken(parsed.data.otp, "otp");
  const supabase = getSupabaseAdmin();

  // Atomic consumption prevents TOCTOU race conditions and enforces max 5 attempts
  const { data: status, error: rpcErr } = await supabase.rpc("verify_and_consume_otp", {
    p_email: email,
    p_purpose: "signup_verify",
    p_otp_hash: otpHash,
  });

  if (rpcErr) {
    return NextResponse.json({ error: "Verification failed. Please retry." }, { status: 500 });
  }
  if (status === "expired") {
    return NextResponse.json({ error: "This code has expired. Request a fresh verification code." }, { status: 400 });
  }
  if (status === "locked") {
    return NextResponse.json({ error: "Too many incorrect attempts. Please request a new code." }, { status: 429 });
  }
  if (status !== "ok") {
    await logSecurityEvent(null, "AUTH_OTP_INVALID", email, ip);
    return NextResponse.json({ error: "Invalid verification code." }, { status: 400 });
  }

  const { data: user, error: userErr } = await supabase
    .from("users")
    .update({ email_verified: true, last_login_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("email", email)
    .select("id, email, full_name, role, school_code, is_active, pending_prn")
    .single();

  if (userErr || !user) {
    return NextResponse.json({ error: "Account not found." }, { status: 404 });
  }
  if ((user as { is_active?: boolean }).is_active === false) {
    return NextResponse.json({ error: "This account has been deactivated." }, { status: 403 });
  }

  // The email is now proven, so it is safe to attach a roster row.
  if (user.role === "student") {
    try {
      const linked = await linkOrCreateStudent({
        userId: user.id,
        email: user.email,
        fullName: user.full_name,
        prn: (user as { pending_prn?: string | null }).pending_prn ?? null,
        schoolCode: user.school_code,
      });
      if (linked.linked || linked.pendingClaims > 0) {
        await supabase.from("users").update({ pending_prn: null }).eq("id", user.id);
      }
    } catch {
      // Never block sign-in on this; retain pending_prn and let the portal claim flow retry.
    }
  }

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
  await logSecurityEvent(user.id, "AUTH_EMAIL_VERIFIED", email, ip);
  return res;
}
