import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { generateOtpCode, hashPassword, hashSecretToken, validatePasswordStrength } from "@/lib/auth/crypto";
import { sendBrevoOtpEmail } from "@/lib/auth/brevo";
import { checkRateLimit, getClientIp, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const signupSchema = z.object({
  email: z.string().min(5).max(254),
  fullName: z.string().trim().min(2).max(120),
  password: z.string().min(10).max(128),
  // Required for students, optional for staff: faculty and administrators have
  // no PRN, but a student without one can never be linked to their marks.
  prn: z
    .string()
    .trim()
    .max(60)
    .regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{2,59}$/, "That does not look like a PRN or provisional number.")
    .optional(),
  setupToken: z.string().max(256).optional(),
});

function setupTokensMatch(supplied: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(supplied).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({
      ok: true,
      demo: true,
      message: "Demo Mode active: use the role switcher in the top bar, or configure Supabase & Brevo in .env.local for live signup.",
    });
  }

  const ip = getClientIp(req);
  const ipAllowed = await checkRateLimit(`signup:ip:${ip}`, 10, 900);
  if (!ipAllowed) {
    return NextResponse.json({ error: "Too many signup attempts. Please try again in 15 minutes." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please check your name, email, and password (min 10 chars)." }, { status: 400 });
  }

  const domainCheck = validateSaiUniversityEmail(parsed.data.email);
  if (!domainCheck.valid) {
    await logSecurityEvent(null, "AUTH_DOMAIN_BLOCKED", parsed.data.email.slice(0, 120), ip);
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const pwdCheck = validatePasswordStrength(parsed.data.password);
  if (!pwdCheck.valid) {
    return NextResponse.json({ error: pwdCheck.error }, { status: 400 });
  }

  const email = domainCheck.normalizedEmail;
  const emailAllowed = await checkRateLimit(`signup:email:${email}`, 3, 600);
  if (!emailAllowed) {
    return NextResponse.json({ error: "Please wait a few minutes before requesting another verification code." }, { status: 429 });
  }

  const supabase = getSupabaseAdmin();

  // Check if already registered
  const { data: existingUser, error: existingErr } = await supabase
    .from("users")
    .select("id, email_verified")
    .eq("email", email)
    .maybeSingle();

  if (existingErr) {
    return NextResponse.json({ error: "Could not verify registration status." }, { status: 500 });
  }

  if (existingUser?.email_verified) {
    // Generic response to minimize account enumeration while guiding user
    return NextResponse.json(
      { error: "An account with this Sai University email is already verified. Please sign in or reset your password." },
      { status: 409 }
    );
  }

  // SECURITY: Never accept client-supplied role. Check server-side staff_allowlist only.
  const { data: staffEntry, error: staffErr } = await supabase
    .from("staff_allowlist")
    .select("assigned_role, school_code")
    .eq("email", email)
    .maybeSingle();

  if (staffErr) {
    return NextResponse.json({ error: "Could not verify staff allowlist." }, { status: 500 });
  }

  // First-run bootstrap: an empty installation has no allowlist and no schools,
  // so the first person through the door becomes the administrator and their
  // school is created from the address. Fail closed if the count query fails.
  const { count: userCount, error: countErr } = await supabase.from("users").select("id", { count: "exact", head: true });
  if (countErr || userCount === null) {
    return NextResponse.json({ error: "Could not check installation state." }, { status: 500 });
  }
  const isFirstUser = userCount === 0;

  let assignedRole = staffEntry ? staffEntry.assigned_role : "student";
  let assignedSchool = staffEntry?.school_code ?? domainCheck.schoolCode;

  if (isFirstUser) {
    // The first account becomes the administrator, so it must prove the operator
    // set up this installation: an env token, not merely "I got here first".
    const setupToken = process.env.MARQ_SETUP_TOKEN;
    if (!setupToken) {
      return NextResponse.json(
        { error: "This installation has no administrator yet and MARQ_SETUP_TOKEN is not set. Ask the operator to configure it." },
        { status: 503 }
      );
    }
    const supplied = typeof parsed.data.setupToken === "string" ? parsed.data.setupToken : "";
    if (!supplied || !setupTokensMatch(supplied, setupToken)) {
      return NextResponse.json(
        { error: "Enter the setup token to create the first administrator account." },
        { status: 403 }
      );
    }
    assignedRole = "admin";
    const sub = (email.split("@")[1] ?? "").split(".")[0].toUpperCase();
    const code = assignedSchool || sub || "SCDS";
    const { data: existingSchool, error: schoolReadErr } = await supabase
      .from("schools")
      .select("code")
      .eq("code", code)
      .maybeSingle();
    if (schoolReadErr) {
      return NextResponse.json({ error: "Could not verify initial school record." }, { status: 500 });
    }
    if (!existingSchool) {
      const { error: schoolInsErr } = await supabase.from("schools").insert({
        code,
        name: `School of ${code}`,
        email_subdomain: code.toLowerCase(),
      });
      if (schoolInsErr && schoolInsErr.code !== "23505") {
        return NextResponse.json({ error: "Could not initialize the school record." }, { status: 500 });
      }
    }
    assignedSchool = code;
  }

  // A student must supply the identifier their marks arrive under. Staff have no
  // PRN, and the first account on an empty install is the administrator.
  if (!staffEntry && !isFirstUser && !parsed.data.prn) {
    return NextResponse.json(
      { error: "Your PRN is required. It is printed on your ID card and is how your marks are matched." },
      { status: 400 }
    );
  }

  if (existingUser) {
    // Do not overwrite password_hash/pending_prn while a valid signup OTP is
    // still live — otherwise a third party can replace the password right before
    // the mailbox owner enters the latest code.
    const { data: activeOtp, error: activeOtpErr } = await supabase
      .from("auth_otps")
      .select("id")
      .eq("email", email)
      .eq("purpose", "signup_verify")
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();
    if (activeOtpErr) {
      return NextResponse.json({ error: "Could not check pending verification status." }, { status: 500 });
    }
    if (activeOtp) {
      return NextResponse.json(
        { error: "A verification code was recently sent to this email. Enter that code or wait for it to expire before registering again." },
        { status: 409 }
      );
    }
  }

  const passwordHash = await hashPassword(parsed.data.password);

  let userId: string;
  if (existingUser) {
    // Re-registering an abandoned unverified account (prior OTP expired): refresh password hash & name
    const { error: updErr } = await supabase
      .from("users")
      .update({
        full_name: parsed.data.fullName,
        password_hash: passwordHash,
        role: assignedRole,
        school_code: assignedSchool,
        pending_prn: parsed.data.prn?.trim().toUpperCase() || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existingUser.id)
      .eq("email_verified", false);
    if (updErr) {
      return NextResponse.json({ error: "Could not initialize account." }, { status: 500 });
    }
    userId = existingUser.id;
  } else {
    const { data: created, error: insErr } = await supabase
      .from("users")
      .insert({
        email,
        full_name: parsed.data.fullName,
        password_hash: passwordHash,
        role: assignedRole,
        school_code: assignedSchool,
        pending_prn: parsed.data.prn?.trim().toUpperCase() || null,
        email_verified: false,
      })
      .select("id")
      .single();

    if (insErr || !created) {
      return NextResponse.json({ error: "Could not create account." }, { status: 500 });
    }
    userId = created.id;
  }

  // Roster linking happens in /api/auth/verify-otp, once the email is proven.

  // Invalidate any prior unused signup OTPs for this email
  await supabase
    .from("auth_otps")
    .update({ used_at: new Date().toISOString() })
    .eq("email", email)
    .eq("purpose", "signup_verify")
    .is("used_at", null);

  const otpCode = generateOtpCode();
  const otpHash = hashSecretToken(otpCode, "otp");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  const { error: otpInsErr } = await supabase.from("auth_otps").insert({
    email,
    purpose: "signup_verify",
    otp_hash: otpHash,
    expires_at: expiresAt,
    ip_address: ip,
  });
  if (otpInsErr) {
    return NextResponse.json({ error: "Could not issue verification code. Please retry." }, { status: 500 });
  }

  const mailRes = await sendBrevoOtpEmail({
    toEmail: email,
    recipientName: parsed.data.fullName,
    otpCode,
    purpose: "signup_verify",
  });

  if (!mailRes.ok) {
    return NextResponse.json({ error: mailRes.error || "Failed to send verification code." }, { status: 502 });
  }

  await logSecurityEvent(userId, "AUTH_SIGNUP_OTP_SENT", email, ip, { role: assignedRole });
  return NextResponse.json({
    ok: true,
    email,
    message: "We sent a 6-digit verification code to your Sai University email. Enter it within 10 minutes.",
  });
}
