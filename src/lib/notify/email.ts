import { getSupabaseAdmin } from "@/lib/db/supabase";

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

export type TransactionalTemplate = "marks_published" | "recheck_update";

export interface TransactionalEmail {
  toEmail: string;
  recipientName?: string;
  subject: string;
  html: string;
  text: string;
  templateType: TransactionalTemplate;
}

export interface SendResult {
  ok: boolean;
  deferred?: boolean;
  error?: string;
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shell(title: string, bodyHtml: string, footer = ""): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#F5F7FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#172235;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #DFE5ED;border-radius:10px;overflow:hidden;">
      <tr>
        <td style="padding:18px 28px;background:#0A1930;color:#F5F7FA;">
          <strong style="font-size:17px;letter-spacing:0.4px;">Marq</strong>
          <span style="font-size:12px;opacity:0.8;margin-left:8px;">Sai University, Chennai</span>
        </td>
      </tr>
      <tr>
        <td style="padding:26px 28px;">
          <h1 style="margin:0 0 14px;font-size:19px;line-height:1.3;">${escapeHtml(title)}</h1>
          ${bodyHtml}
        </td>
      </tr>
      ${footer ? `<tr><td style="padding:14px 28px;border-top:1px solid #DFE5ED;font-size:11px;color:#64748B;">${footer}</td></tr>` : ""}
    </table>
  </body>
</html>`;
}

/** Sends one transactional email and records it in email_outbox either way. */
/** Brevo allows 300/day on the free tier; bulk mail stops well short of it. */
const BULK_DAILY_CAP = 200;

export async function sendTransactionalEmail(email: TransactionalEmail): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || "Marq - Sai University Portal";

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch {
    return { ok: false, error: "Database not configured." };
  }

  // Bulk mail shares the provider's daily allowance with login OTPs, so it stops
  // at a cap that always leaves room for authentication codes.
  if (email.templateType === "marks_published" || email.templateType === "recheck_update") {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const { count: sentToday } = await supabase
      .from("email_outbox")
      .select("id", { count: "exact", head: true })
      .eq("status", "sent")
      .neq("template_type", "signup_otp")
      .neq("template_type", "password_reset_otp")
      .gte("created_at", startOfDay.toISOString());
    if ((sentToday ?? 0) >= BULK_DAILY_CAP) {
      return {
        ok: false,
        deferred: true,
        error: "Daily bulk-email allowance reached; the in-app notification still went out.",
      };
    }
  }

  const { data: outboxRow } = await supabase
    .from("email_outbox")
    .insert({
      recipient_email: email.toEmail,
      template_type: email.templateType,
      subject: email.subject,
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

  try {
    const res = await fetch(BREVO_ENDPOINT, {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: email.toEmail, name: email.recipientName || email.toEmail }],
        subject: email.subject,
        htmlContent: email.html,
        textContent: email.text,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      if (outboxRow?.id) {
        await supabase
          .from("email_outbox")
          .update({ status: "failed", error_message: `Brevo HTTP ${res.status}: ${detail}` })
          .eq("id", outboxRow.id);
      }
      return { ok: false, error: `Brevo HTTP ${res.status}` };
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
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network error";
    if (outboxRow?.id) {
      await supabase
        .from("email_outbox")
        .update({ status: "failed", error_message: message.slice(0, 300) })
        .eq("id", outboxRow.id);
    }
    return { ok: false, error: message };
  }
}

export function marksPublishedEmail(params: {
  name: string;
  courseTitle: string;
  courseCode: string;
  assessmentTitles: string[];
  appUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `${params.courseCode}: ${params.assessmentTitles.length} assessment${params.assessmentTitles.length === 1 ? "" : "s"} published`;
  const list = params.assessmentTitles.map((t) => `<li style="margin:2px 0;">${escapeHtml(t)}</li>`).join("");
  const html = shell(
    "New marks are available",
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.55;color:#475569;">
       Hello ${escapeHtml(params.name)}, marks have been published for <strong>${escapeHtml(params.courseTitle)}</strong> (${escapeHtml(params.courseCode)}).
     </p>
     <ul style="margin:0 0 18px;padding-left:18px;font-size:14px;color:#172235;">${list}</ul>
     <p style="margin:0 0 20px;">
       <a href="${escapeHtml(params.appUrl)}" style="display:inline-block;padding:10px 18px;background:#102747;color:#FFFFFF;border-radius:6px;text-decoration:none;font-size:14px;font-weight:600;">Open Marq</a>
     </p>
     <p style="margin:0;font-size:12px;color:#64748B;">If you believe a mark is wrong, raise a recheck from the portal before the window closes.</p>`,
    "You are receiving this because you are enrolled in this course."
  );
  const text = `Hello ${params.name},\n\nMarks have been published for ${params.courseTitle} (${params.courseCode}):\n${params.assessmentTitles
    .map((t) => ` - ${t}`)
    .join("\n")}\n\nOpen Marq: ${params.appUrl}\n`;
  return { subject, html, text };
}

export function recheckUpdateEmail(params: {
  name: string;
  courseTitle: string;
  assessmentTitle: string;
  outcome: string;
  previousScore: number | null;
  updatedScore: number | null;
  appUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `Recheck ${params.outcome}: ${params.assessmentTitle}`;
  const scoreLine =
    params.previousScore !== null && params.updatedScore !== null
      ? `<p style="margin:0 0 12px;font-size:14px;color:#172235;">Score: <strong>${params.previousScore}</strong> &rarr; <strong>${params.updatedScore}</strong></p>`
      : "";
  const html = shell(
    "Your recheck has been resolved",
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.55;color:#475569;">
       Hello ${escapeHtml(params.name)}, your recheck for <strong>${escapeHtml(params.assessmentTitle)}</strong>
       (${escapeHtml(params.courseTitle)}) was <strong>${escapeHtml(params.outcome)}</strong>.
     </p>
     ${scoreLine}
     <p style="margin:0 0 20px;">
       <a href="${escapeHtml(params.appUrl)}" style="display:inline-block;padding:10px 18px;background:#102747;color:#FFFFFF;border-radius:6px;text-decoration:none;font-size:14px;font-weight:600;">View in Marq</a>
     </p>`,
    "You are receiving this because you raised this recheck."
  );
  const text = `Hello ${params.name},\n\nYour recheck for ${params.assessmentTitle} (${params.courseTitle}) was ${params.outcome}.\n${params.appUrl}\n`;
  return { subject, html, text };
}
