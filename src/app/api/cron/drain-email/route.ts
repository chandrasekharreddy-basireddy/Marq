import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { sendTransactionalEmail } from "@/lib/notify/email";

export const maxDuration = 60;

/**
 * Drains the email queue.
 *
 * Publishing enqueues; this sends. A 400-student publish therefore costs one
 * insert instead of 400 sequential API calls inside a 60-second budget.
 * Protected by CRON_SECRET so it cannot be triggered from the internet.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // Fail closed: an unauthenticated endpoint that sends mail is a spam relay.
    return NextResponse.json({ error: "Cron secret is not configured." }, { status: 503 });
  }
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const { data: batch } = await supabase
    .from("email_queue")
    .select("id, to_email, to_name, template_type, subject, html, text, attempts")
    .eq("status", "pending")
    .order("created_at")
    .limit(40);

  let sent = 0;
  let failed = 0;

  for (const row of batch ?? []) {
    await supabase.from("email_queue").update({ status: "sending" }).eq("id", row.id);
    const result = await sendTransactionalEmail({
      toEmail: row.to_email,
      // The field is `recipientName`; sending `toName` through the old `as never`
      // cast type-checked as nothing and reached Brevo undefined, so every drained
      // email was addressed to the address itself.
      recipientName: row.to_name ?? undefined,
      templateType: row.template_type,
      subject: row.subject,
      html: row.html,
      text: row.text,
    });

    if (result.ok) {
      sent++;
      await supabase
        .from("email_queue")
        .update({ status: "sent", sent_at: new Date().toISOString() })
        .eq("id", row.id);
    } else {
      failed++;
      const attempts = Number(row.attempts ?? 0) + 1;
      await supabase
        .from("email_queue")
        .update({
          status: attempts >= 3 ? "failed" : "pending",
          attempts,
          last_error: (result.error ?? "send failed").slice(0, 300),
        })
        .eq("id", row.id);
    }
  }

  // What is still queued after this batch, not `batch - sent - failed` (which is
  // always zero: every row in the batch is counted one way or the other).
  const { count: stillPending } = await supabase
    .from("email_queue")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");

  return NextResponse.json(
    { ok: true, sent, failed, remaining: stillPending ?? 0 },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
