import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { generateOtpCode, hashSecretToken } from "@/lib/auth/crypto";
import { sendBrevoOtpEmail } from "@/lib/auth/brevo";
import { checkRateLimit, getClientIp, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const forgotSchema = z.object({
  email: z.string().min(5).max(254),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ error: "Disabled in Demo Mode." }, { status: 400 });
  }

  const ip = getClientIp(req);
  if (!(await checkRateLimit(`forgot:ip:${ip}`, 8, 900))) {
    return NextResponse.json({ error: "Too many reset requests. Please try again later." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = forgotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid Sai University email." }, { status: 400 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  if (
    !(await checkRateLimit(`forgot:email:${email}`, 2, 300)) ||
    !(await checkRateLimit(`forgot:day:${email}`, 6, 86400))
  ) {
    return NextResponse.json({ error: "Please wait before requesting another reset code." }, { status: 429 });
  }

  const supabase = getSupabaseAdmin();
  const { data: user, error: userErr } = await supabase
    .from("users")
    .select("id, full_name, is_active")
    .eq("email", email)
    .maybeSingle();

  if (userErr) {
    return NextResponse.json({ error: "Could not process password reset request." }, { status: 500 });
  }

  // Always return generic success to prevent account enumeration
  if (user && user.is_active) {
    await supabase
      .from("auth_otps")
      .update({ used_at: new Date().toISOString() })
      .eq("email", email)
      .eq("purpose", "password_reset")
      .is("used_at", null);

    const otpCode = generateOtpCode();
    const otpHash = hashSecretToken(otpCode, "otp");
    const { error: otpInsErr } = await supabase.from("auth_otps").insert({
      email,
      purpose: "password_reset",
      otp_hash: otpHash,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      ip_address: ip,
    });
    if (!otpInsErr) {
      await sendBrevoOtpEmail({
        toEmail: email,
        recipientName: user.full_name,
        otpCode,
        purpose: "password_reset",
      });
      await logSecurityEvent(user.id, "AUTH_PASSWORD_RESET_OTP_SENT", email, ip);
    }
  }

  return NextResponse.json({
    ok: true,
    message: "If an account exists for that Sai University email, we sent a 6-digit password reset code.",
  });
}
