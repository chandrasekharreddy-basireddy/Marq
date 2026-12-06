import { getSupabaseAdmin } from "@/lib/db/supabase";
import { fetchAllRows } from "@/lib/db/paged";
import { sendPushToSubscriptions, pushConfigured, StoredSubscription } from "@/lib/notify/push";
import { sendTransactionalEmail } from "@/lib/notify/email";

export type NotificationKind = "marks_published" | "recheck_update" | "attendance_alert" | "system";

export interface NotifyInput {
  userIds: string[];
  kind: NotificationKind;
  title: string;
  body: string;
  link?: string;
  /** Optional email body, built per recipient so the name can be personalised. */
  email?: (user: { id: string; email: string; fullName: string }) => {
    subject: string;
    html: string;
    text: string;
  };
  /** Hard cap on emails per call, so a 200-student publish cannot burn the Brevo quota. */
  maxEmails?: number;
}

export interface NotifyResult {
  inApp: number;
  push: number;
  emails: number;
  emailErrors: number;
  pushConfigured: boolean;
}

const CHUNK = 500;

/**
 * How many ids go into one `.in(...)` filter.
 *
 * PostgREST takes the filter on the URL, so 400 UUIDs is a 15 KB request line
 * that a proxy can refuse outright; it is also the unit the 1000-row response cap
 * applies to, which is why the push read below is paged as well.
 */
const ID_CHUNK = 100;

function chunkIds(ids: string[], size: number = ID_CHUNK): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/**
 * The single entry point for "tell these people something happened".
 * Writes in-app rows, sends push to registered devices, and optionally emails.
 * Every channel is best-effort: a failure never breaks the calling route.
 */
export async function notifyUsers(input: NotifyInput): Promise<NotifyResult> {
  const userIds = Array.from(new Set(input.userIds)).filter(Boolean);
  const result: NotifyResult = {
    inApp: 0,
    push: 0,
    emails: 0,
    emailErrors: 0,
    pushConfigured: pushConfigured(),
  };
  if (userIds.length === 0) return result;

  const supabase = getSupabaseAdmin();

  // 1. In-app rows
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const batch = userIds.slice(i, i + CHUNK).map((userId) => ({
      user_id: userId,
      kind: input.kind,
      title: input.title.slice(0, 160),
      body: input.body.slice(0, 600),
      link: input.link ?? null,
    }));
    const { error } = await supabase.from("notifications").insert(batch);
    if (!error) result.inApp += batch.length;
  }

  // 2. Push
  //
  // A cohort publish can name 400 students, each with a phone and a laptop: that
  // is more subscription rows than PostgREST returns in one response, and it
  // says nothing when it truncates, so the students past the cap simply never
  // got a push. Read it in id chunks and page each chunk.
  const subs: StoredSubscription[] = [];
  for (const slice of chunkIds(userIds)) {
    try {
      const rows = await fetchAllRows<StoredSubscription>((from, to) =>
        supabase
          .from("push_subscriptions")
          .select("id, user_id, endpoint, p256dh, auth_key")
          .in("user_id", slice)
          .order("id")
          .range(from, to)
      );
      subs.push(...rows);
    } catch {
      // Push is best-effort: a failed read must not cost the in-app rows.
    }
  }

  if (subs.length > 0) {
    const push = await sendPushToSubscriptions(subs as StoredSubscription[], {
      title: input.title,
      body: input.body,
      url: input.link || "/",
    });
    result.push = push.sent;
  }

  // 3. Email
  if (input.email) {
    const recipients: { id: string; email: string; full_name: string | null }[] = [];
    for (const slice of chunkIds(userIds)) {
      const { data } = await supabase
        .from("users")
        .select("id, email, full_name")
        .in("id", slice)
        .eq("is_active", true);
      for (const u of data ?? []) {
        recipients.push(u as { id: string; email: string; full_name: string | null });
      }
    }

    const cap = input.maxEmails ?? 100;
    const capped = recipients.slice(0, cap);

    for (const user of capped) {
      const content = input.email({
        id: user.id as string,
        email: user.email as string,
        fullName: (user.full_name as string) || (user.email as string),
      });
      const sent = await sendTransactionalEmail({
        toEmail: user.email as string,
        recipientName: (user.full_name as string) || undefined,
        subject: content.subject,
        html: content.html,
        text: content.text,
        templateType: input.kind === "recheck_update" ? "recheck_update" : "marks_published",
      });
      if (sent.ok) result.emails++;
      else result.emailErrors++;
    }
  }

  return result;
}
