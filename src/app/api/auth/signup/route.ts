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
  prn: z.string().trim().max(40).optional(),
  provisionalNo: z.string().trim().max(40).optional(),
  applicationNo: z.string().trim().max(40).optional(),
});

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

  // Check if already verified
  const { data: existingUser } = await supabase
    .from("users")
    .select("id, email_verified")
    .eq("email", email)
    .maybeSingle();

  if (existingUser?.email_verified) {
    // Generic response to minimize account enumeration while guiding user
    return NextResponse.json(
      { error: "An account with this Sai University email is already verified. Please sign in or reset your password." },
      { status: 409 }
    );
  }

  // SECURITY: Never accept client-supplied role. Check server-side staff_allowlist only.
  const { data: staffEntry } = await supabase
    .from("staff_allowlist")
    .select("assigned_role, school_code")
    .eq("email", email)
    .maybeSingle();

  const assignedRole = staffEntry ? staffEntry.assigned_role : "student";
  const assignedSchool = staffEntry?.school_code ?? domainCheck.schoolCode;
  const passwordHash = await hashPassword(parsed.data.password);

  let userId: string;
  if (existingUser) {
    // Re-registering an unverified account: refresh password hash & name
    const { error: updErr } = await supabase
      .from("users")
      .update({
        full_name: parsed.data.fullName,
        password_hash: passwordHash,
        role: assignedRole,
        school_code: assignedSchool,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existingUser.id);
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
        email_verified: false,
      })
      .select("id")
      .single();

    if (insErr || !created) {
      return NextResponse.json({ error: "Could not create account." }, { status: 500 });
    }
    userId = created.id;
  }

  // Link to a pre-existing roster row. Roster imports usually carry a PRN but no
  // email, so the PRN is checked first — inserting a second row for the same
  // PRN silently failed on the unique constraint and left the account orphaned.
  if (assignedRole === "student") {
    const prn = parsed.data.prn?.trim().toUpperCase() || null;
    let linked = false;

    if (prn) {
      const { data: byPrn } = await supabase
        .from("students")
        .select("id, user_id, email")
        .or(`prn.eq.${prn},provisional_no.eq.${prn},application_no.eq.${prn}`)
        .limit(1);

      const row = byPrn?.[0];
      if (row && (!row.user_id || row.user_id === userId)) {
        await supabase
          .from("students")
          .update({ user_id: userId, email: row.email ?? email })
          .eq("id", row.id);
        linked = true;
      }
    }

    if (!linked) {
      const { data: byEmail } = await supabase
        .from("students")
        .select("id")
        .eq("email", email)
        .maybeSingle();

      if (byEmail) {
        await supabase.from("students").update({ user_id: userId }).eq("id", byEmail.id);
        linked = true;
      }
    }

    if (!linked && assignedSchool) {
      const { error: studentErr } = await supabase.from("students").insert({
        user_id: userId,
        email,
        full_name: parsed.data.fullName,
        school_code: assignedSchool,
        batch_year: new Date().getFullYear() + 3,
        prn,
        provisional_no: parsed.data.provisionalNo || null,
        application_no: parsed.data.applicationNo || null,
      });
      // A failure here must not block the account: the student can claim their
      // roster row from the portal instead of being stuck on an empty ledger.
      if (studentErr) {
        await logSecurityEvent(userId, "SIGNUP_STUDENT_ROW_FAILED", studentErr.message.slice(0, 120), getClientIp(req));
      }
    }
  }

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

  await supabase.from("auth_otps").insert({
    email,
    purpose: "signup_verify",
    otp_hash: otpHash,
    expires_at: expiresAt,
    ip_address: ip,
  });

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
