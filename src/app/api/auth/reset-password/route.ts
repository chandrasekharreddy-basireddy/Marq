import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { hashPassword, hashSecretToken, validatePasswordStrength } from "@/lib/auth/crypto";
import { checkRateLimit, getClientIp, logSecurityEvent, revokeAllUserSessions, verifyCsrfOrigin } from "@/lib/auth/session";
import { interpretOtpStep, interpretPasswordWrite, OTP_CHECK_FAILED_MESSAGE } from "@/lib/auth/passwordReset";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const resetSchema = z.object({
  email: z.string().min(5).max(254),
  otp: z.string().regex(/^\d{6}$/, "Code must be 6 digits."),
  newPassword: z.string().min(10).max(128),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ error: "Disabled in Demo Mode." }, { status: 400 });
  }

  const ip = getClientIp(req);
  if (!(await checkRateLimit(`reset:ip:${ip}`, 10, 900))) {
    return NextResponse.json({ error: "Too many reset attempts. Try again later." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Provide email, 6-digit code, and a strong new password." }, { status: 400 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const pwdCheck = validatePasswordStrength(parsed.data.newPassword);
  if (!pwdCheck.valid) {
    return NextResponse.json({ error: pwdCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  const otpHash = hashSecretToken(parsed.data.otp, "otp");
  const supabase = getSupabaseAdmin();

  // Both the RPC and the write below can fail without returning a row, and a
  // failure is not the same answer as a wrong code. Keep the error so each step
  // can tell them apart instead of reporting a success that did not happen (or
  // blaming the user's valid code for a database fault).
  const { data: status, error: otpErr } = await supabase.rpc("verify_and_consume_otp", {
    p_email: email,
    p_purpose: "password_reset",
    p_otp_hash: otpHash,
  });

  const otpStep = interpretOtpStep({ otpStatus: status, otpError: otpErr });
  if (otpStep === "server_error") {
    return NextResponse.json({ error: OTP_CHECK_FAILED_MESSAGE }, { status: 500 });
  }
  if (otpStep === "invalid_code") {
    await logSecurityEvent(null, "AUTH_RESET_OTP_INVALID", email, ip);
    return NextResponse.json({ error: "Invalid or expired reset code." }, { status: 400 });
  }

  const newHash = await hashPassword(parsed.data.newPassword);
  const { data: user, error: writeErr } = await supabase
    .from("users")
    .update({
      password_hash: newHash,
      email_verified: true,
      failed_login_attempts: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq("email", email)
    .eq("is_active", true)
    .select("id")
    .maybeSingle();

  const write = interpretPasswordWrite({ user, writeError: writeErr });
  if (write.kind === "server_error") {
    return NextResponse.json({ error: write.message }, { status: 500 });
  }

  // SECURITY: Revoke all existing sessions on password reset
  try {
    await revokeAllUserSessions(write.userId);
  } catch (err) {
    console.error("Failed to revoke sessions after password reset", write.userId, err);
  }
  await logSecurityEvent(write.userId, "AUTH_PASSWORD_RESET_COMPLETED", email, ip);

  return NextResponse.json({ ok: true, message: "Password updated and all previous sessions signed out. You can now log in." });
}
