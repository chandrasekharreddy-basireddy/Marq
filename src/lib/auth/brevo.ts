import { getSupabaseAdmin } from "@/lib/db/supabase";

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const DAILY_QUOTA_SOFT_CAP = 280; // Reserve 20/day buffer under Brevo's 300/day free cap

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface SendOtpEmailParams {
  toEmail: string;
  recipientName: string;
  otpCode: string;
  purpose: "signup_verify" | "password_reset";
}

export async function sendBrevoOtpEmail(params: SendOtpEmailParams): Promise<{
  ok: boolean;
  messageId?: string;
  error?: string;
}> {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || "Marq — Sai University Portal";

  const templateType = params.purpose === "signup_verify" ? "signup_otp" : "password_reset_otp";
  // The code goes in the body only. A subject line is shown on lock screens and
  // logged in email_outbox.subject in clear text, so it must not carry the OTP.
  const subject =
    params.purpose === "signup_verify"
      ? "Your Marq verification code"
      : "Reset your Marq password";

  const supabase = getSupabaseAdmin();

  // Check daily Brevo quota before firing API call
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const { count: sentToday } = await supabase
    .from("email_outbox")
    .select("id", { count: "exact", head: true })
    .eq("status", "sent")
    .gte("created_at", startOfDay.toISOString());

  if ((sentToday ?? 0) >= DAILY_QUOTA_SOFT_CAP) {
    await supabase.from("email_outbox").insert({
      recipient_email: params.toEmail,
      template_type: templateType,
      subject,
      status: "failed",
      error_message: "Daily Brevo email quota soft cap reached",
    });
    return {
      ok: false,
      error: "Email verification service is temporarily at daily capacity. Please try again shortly or contact your portal administrator.",
    };
  }

  // Insert queued outbox row
  const { data: outboxRow } = await supabase
    .from("email_outbox")
    .insert({
      recipient_email: params.toEmail,
      template_type: templateType,
      subject,
      status: "queued",
    })
    .select("id")
    .single();

  if (!apiKey || !senderEmail) {
    if (outboxRow?.id) {
      await supabase
        .from("email_outbox")
        .update({ status: "failed", error_message: "Missing BREVO_API_KEY or BREVO_SENDER_EMAIL" })
        .eq("id", outboxRow.id);
    }
    return { ok: false, error: "Email delivery is not configured on the server." };
  }

  const safeName = escapeHtml(params.recipientName || "SaiU Member");
  const safeOtp = escapeHtml(params.otpCode);
  const actionLine =
    params.purpose === "signup_verify"
      ? "Use this 6-digit code to verify your Sai University email and activate your Marq account."
      : "Use this 6-digit code to reset your Marq portal password. If you did not request this, you can safely ignore this email.";

  const htmlContent = `
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#FAF8F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#152238;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E2DCD0;border-radius:10px;overflow:hidden;">
      <tr>
        <td style="padding:20px 28px;background:#152238;color:#FAF8F4;">
          <strong style="font-size:18px;letter-spacing:0.4px;">Marq</strong>
          <span style="font-size:12px;opacity:0.8;margin-left:8px;">Sai University, Chennai</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 12px;font-size:15px;">Hello ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.55;color:#4A5568;">${actionLine}</p>
          <div style="text-align:center;margin:24px 0;padding:18px;background:#FAF8F4;border:1px dashed #B08938;border-radius:8px;">
            <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#152238;">${safeOtp}</span>
          </div>
          <p style="margin:0;font-size:12px;color:#64748B;">This code expires in <strong>10 minutes</strong> and can only be used once. Never share this code with anyone.</p>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();

  const textContent = `Hello ${params.recipientName || "SaiU Member"},\n\n${actionLine}\n\nYour Marq code: ${params.otpCode}\n\nThis code expires in 10 minutes and can only be used once.\n\n— Marq, Sai University Chennai`;

  try {
    const res = await fetch(BREVO_ENDPOINT, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: params.toEmail, name: params.recipientName || params.toEmail }],
        subject,
        htmlContent,
        textContent,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const errText = (await res.text()).slice(0, 300);
      if (outboxRow?.id) {
        await supabase
          .from("email_outbox")
          .update({ status: "failed", error_message: `Brevo HTTP ${res.status}: ${errText}` })
          .eq("id", outboxRow.id);
      }
      return { ok: false, error: "Could not deliver verification email. Please try again in a minute." };
    }

    const payload = (await res.json()) as { messageId?: string };
    if (outboxRow?.id) {
      await supabase
        .from("email_outbox")
        .update({
          status: "sent",
          provider_message_id: payload.messageId ?? null,
          sent_at: new Date().toISOString(),
        })
        .eq("id", outboxRow.id);
    }
    return { ok: true, messageId: payload.messageId };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network error";
    if (outboxRow?.id) {
      await supabase
        .from("email_outbox")
        .update({ status: "failed", error_message: message.slice(0, 300) })
        .eq("id", outboxRow.id);
    }
    return { ok: false, error: "Verification email service timed out. Please retry." };
  }
}
