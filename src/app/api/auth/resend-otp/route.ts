import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { generateOtpCode, hashSecretToken } from "@/lib/auth/crypto";
import { sendBrevoOtpEmail } from "@/lib/auth/brevo";
import { checkRateLimit, getClientIp, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const resendSchema = z.object({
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
  if (!(await checkRateLimit(`resend:ip:${ip}`, 6, 600))) {
    return NextResponse.json({ error: "Too many resend requests. Please wait a few minutes." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = resendSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid email is required." }, { status: 400 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  // 60-second cooldown and daily cap per email to protect Brevo daily quota
  if (
    !(await checkRateLimit(`resend:cooldown:${email}`, 1, 60)) ||
    !(await checkRateLimit(`resend:day:${email}`, 10, 86400))
  ) {
    return NextResponse.json({ error: "Please wait before requesting another verification code." }, { status: 429 });
  }

  const supabase = getSupabaseAdmin();
  const { data: user, error: userErr } = await supabase
    .from("users")
    .select("id, full_name, email_verified")
    .eq("email", email)
    .maybeSingle();

  if (userErr) {
    return NextResponse.json({ error: "Could not process verification resend." }, { status: 500 });
  }

  const genericMessage = "If an unverified account exists, a new code has been sent.";
  if (!user || user.email_verified) {
    return NextResponse.json({ ok: true, message: genericMessage });
  }

  await supabase
    .from("auth_otps")
    .update({ used_at: new Date().toISOString() })
    .eq("email", email)
    .eq("purpose", "signup_verify")
    .is("used_at", null);

  const otpCode = generateOtpCode();
  const otpHash = hashSecretToken(otpCode, "otp");
  const { error: otpInsErr } = await supabase.from("auth_otps").insert({
    email,
    purpose: "signup_verify",
    otp_hash: otpHash,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    ip_address: ip,
  });
  if (otpInsErr) {
    return NextResponse.json({ error: "Could not issue verification code. Please retry." }, { status: 500 });
  }

  await sendBrevoOtpEmail({
    toEmail: email,
    recipientName: user.full_name,
    otpCode,
    purpose: "signup_verify",
  });

  return NextResponse.json({ ok: true, message: genericMessage });
}
