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
  // 60-second cooldown per email to protect Brevo daily quota
  if (!(await checkRateLimit(`resend:cooldown:${email}`, 1, 60))) {
    return NextResponse.json({ error: "Please wait 60 seconds before requesting another code." }, { status: 429 });
  }

  const supabase = getSupabaseAdmin();
  const { data: user } = await supabase
    .from("users")
    .select("id, full_name, email_verified")
    .eq("email", email)
    .maybeSingle();

  if (!user || user.email_verified) {
    return NextResponse.json({ ok: true, message: "If an unverified account exists, a new code has been sent." });
  }

  await supabase
    .from("auth_otps")
    .update({ used_at: new Date().toISOString() })
    .eq("email", email)
    .eq("purpose", "signup_verify")
    .is("used_at", null);

  const otpCode = generateOtpCode();
  const otpHash = hashSecretToken(otpCode, "otp");
  await supabase.from("auth_otps").insert({
    email,
    purpose: "signup_verify",
    otp_hash: otpHash,
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    ip_address: ip,
  });

  const mailRes = await sendBrevoOtpEmail({
    toEmail: email,
    recipientName: user.full_name,
    otpCode,
    purpose: "signup_verify",
  });
  if (!mailRes.ok) {
    return NextResponse.json({ error: mailRes.error }, { status: 502 });
  }

  return NextResponse.json({ ok: true, message: "A fresh 6-digit code has been sent to your Sai University email." });
}
