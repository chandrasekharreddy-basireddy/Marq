import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { sendTransactionalEmail } from "@/lib/notify/email";
import {
  CLAIM_STALE_MS,
  DRAIN_BATCH,
  MAX_ATTEMPTS,
  drainBudgetExhausted,
  nextQueueStatus,
  staleClaimCutoff,
} from "@/lib/notify/queue";

export const maxDuration = 60;

const SELECT_COLUMNS = "id, to_email, to_name, template_type, subject, html, text, attempts, status";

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

  const startedAt = Date.now();
  const supabase = getSupabaseAdmin();
  const cutoff = staleClaimCutoff(Date.now());

  // A claim that used up its attempts while a run was dying will never be sent:
  // park it as failed instead of leaving it in `sending` for good.
  await supabase
    .from("email_queue")
    .update({ status: "failed", last_error: "Interrupted run; attempts exhausted." })
    .eq("status", "sending")
    .gte("attempts", MAX_ATTEMPTS)
    .or(`claimed_at.is.null,claimed_at.lt.${cutoff}`);

  // Rows a previous run claimed and never finished. They are invisible to the
  // `pending` query, so without this pass the mail is never sent and the
  // student is never told. Delivery is at-least-once: a claim that died after
  // the provider accepted the mail may be sent twice, which is the side to err
  // on — the alternative is a student who is never told their marks are out.
  const { data: stranded } = await supabase
    .from("email_queue")
    .select(SELECT_COLUMNS)
    .eq("status", "sending")
    .lt("attempts", MAX_ATTEMPTS)
    .or(`claimed_at.is.null,claimed_at.lt.${cutoff}`)
    .order("created_at")
    .limit(DRAIN_BATCH);

  const { data: pending } = await supabase
    .from("email_queue")
    .select(SELECT_COLUMNS)
    .eq("status", "pending")
    .order("created_at")
    .limit(Math.max(0, DRAIN_BATCH - (stranded?.length ?? 0)));

  const batch = [...(stranded ?? []), ...(pending ?? [])];

  let sent = 0;
  let failed = 0;
  let reclaimed = 0;
  let skipped = 0;

  for (const row of batch) {
    // Out of time: stop claiming. The rows left alone are still `pending`, so
    // the next run picks them up — a claim would have stranded them.
    if (drainBudgetExhausted(startedAt, Date.now())) break;

    const attempts = Number(row.attempts ?? 0) + 1;
    const claimAt = new Date().toISOString();

    // Claim the row before sending. The attempt is counted here, so a run that
    // dies mid-send still consumes one and a poison row cannot loop forever.
    let claim = supabase
      .from("email_queue")
      .update({ status: "sending", claimed_at: claimAt, attempts })
      .eq("id", row.id)
      .eq("status", row.status);
    if (row.status === "sending") {
      // Only take a claim that is still stale, in case a parallel run got there.
      claim = claim.or(`claimed_at.is.null,claimed_at.lt.${cutoff}`);
    }
    const { data: claimed } = await claim.select("id");

    if (!claimed || claimed.length === 0) {
      skipped++;
      continue;
    }
    if (row.status === "sending") reclaimed++;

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
      await supabase
        .from("email_queue")
        .update({
          status: nextQueueStatus(attempts),
          last_error: (result.error ?? "send failed").slice(0, 300),
          claimed_at: null,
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
    { ok: true, sent, failed, reclaimed, skipped, remaining: stillPending ?? 0, staleAfterMs: CLAIM_STALE_MS },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
