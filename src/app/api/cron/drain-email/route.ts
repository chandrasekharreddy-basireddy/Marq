import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { sendTransactionalEmail, type TransactionalTemplate } from "@/lib/notify/email";
import {
  CLAIM_STALE_MS,
  DRAIN_BATCH,
  MAX_ATTEMPTS,
  drainBudgetExhausted,
  nextQueueStatus,
  staleClaimCutoff,
} from "@/lib/notify/queue";
import { reportServerError } from "@/lib/observability/sentry";

export const maxDuration = 60;

const SELECT_COLUMNS = "id, to_email, to_name, template_type, subject, html, text, attempts, status";
const KNOWN_TEMPLATES = new Set<TransactionalTemplate>(["marks_published", "recheck_update"]);

function asTemplate(value: string): TransactionalTemplate | null {
  return KNOWN_TEMPLATES.has(value as TransactionalTemplate) ? (value as TransactionalTemplate) : null;
}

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
  const { error: parkErr } = await supabase
    .from("email_queue")
    .update({ status: "failed", last_error: "Interrupted run; attempts exhausted." })
    .eq("status", "sending")
    .gte("attempts", MAX_ATTEMPTS)
    .or(`claimed_at.is.null,claimed_at.lt.${cutoff}`);
  if (parkErr) {
    reportServerError(parkErr, { area: "cron", operation: "park_exhausted_claims" });
  }

  // Rows a previous run claimed and never finished. They are invisible to the
  // `pending` query, so without this pass the mail is never sent and the
  // student is never told. Delivery is at-least-once: a claim that died after
  // the provider accepted the mail may be sent twice, which is the side to err
  // on — the alternative is a student who is never told their marks are out.
  const { data: stranded, error: strandedErr } = await supabase
    .from("email_queue")
    .select(SELECT_COLUMNS)
    .eq("status", "sending")
    .lt("attempts", MAX_ATTEMPTS)
    .or(`claimed_at.is.null,claimed_at.lt.${cutoff}`)
    .order("created_at")
    .limit(DRAIN_BATCH);

  const { data: pending, error: pendingErr } = await supabase
    .from("email_queue")
    .select(SELECT_COLUMNS)
    .eq("status", "pending")
    .order("created_at")
    .limit(Math.max(0, DRAIN_BATCH - (stranded?.length ?? 0)));

  if (strandedErr || pendingErr) {
    reportServerError(strandedErr ?? pendingErr, {
      area: "cron",
      operation: "read_email_queue",
      extra: { strandedFailed: Boolean(strandedErr), pendingFailed: Boolean(pendingErr) },
    });
    return NextResponse.json({ error: "Could not read email queue." }, { status: 500 });
  }

  const batch = [...(stranded ?? []), ...(pending ?? [])];

  let sent = 0;
  let failed = 0;
  let deferred = 0;
  let reclaimed = 0;
  let skipped = 0;

  for (const row of batch) {
    // Out of time: stop claiming. The rows left alone are still `pending`, so
    // the next run picks them up — a claim would have stranded them.
    if (drainBudgetExhausted(startedAt, Date.now())) break;

    const priorAttempts = Number(row.attempts ?? 0);
    const attempts = priorAttempts + 1;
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

    const templateType = asTemplate(row.template_type);
    if (!templateType) {
      failed++;
      reportServerError(new Error(`Unknown email_queue template_type: ${row.template_type}`), {
        area: "cron",
        operation: "invalid_template_type",
        extra: { queueRowId: row.id },
      });
      await supabase
        .from("email_queue")
        .update({
          status: "failed",
          last_error: `Unknown template_type: ${row.template_type}`.slice(0, 300),
          claimed_at: null,
        })
        .eq("id", row.id);
      continue;
    }

    const result = await sendTransactionalEmail({
      toEmail: row.to_email,
      recipientName: row.to_name ?? undefined,
      templateType,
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
    } else if (result.deferred) {
      // Daily cap reached: put the row back as pending without consuming an attempt.
      deferred++;
      await supabase
        .from("email_queue")
        .update({
          status: "pending",
          attempts: priorAttempts,
          last_error: (result.error ?? "deferred").slice(0, 300),
          claimed_at: null,
        })
        .eq("id", row.id);
      break;
    } else {
      failed++;
      const status = nextQueueStatus(attempts);
      if (status === "failed") {
        reportServerError(new Error(result.error ?? "email delivery permanently failed"), {
          area: "cron",
          operation: "drain_email_permanent_failure",
          extra: { queueRowId: row.id, attempts, templateType },
        });
      }
      await supabase
        .from("email_queue")
        .update({
          status,
          last_error: (result.error ?? "send failed").slice(0, 300),
          claimed_at: null,
        })
        .eq("id", row.id);
    }
  }

  // Count rows still waiting to be delivered (`pending` or in-flight/stalled `sending`).
  const { count: stillQueued } = await supabase
    .from("email_queue")
    .select("id", { count: "exact", head: true })
    .in("status", ["pending", "sending"]);

  return NextResponse.json(
    { ok: true, sent, failed, deferred, reclaimed, skipped, remaining: stillQueued ?? 0, staleAfterMs: CLAIM_STALE_MS },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
