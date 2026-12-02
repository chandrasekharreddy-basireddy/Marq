import { getSupabaseAdmin } from "@/lib/db/supabase";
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
  const { data: subs } = await supabase
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth_key")
    .in("user_id", userIds);

  if (subs && subs.length > 0) {
    const push = await sendPushToSubscriptions(subs as StoredSubscription[], {
      title: input.title,
      body: input.body,
      url: input.link || "/",
    });
    result.push = push.sent;
  }

  // 3. Email
  if (input.email) {
    const { data: users } = await supabase
      .from("users")
      .select("id, email, full_name")
      .in("id", userIds)
      .eq("is_active", true);

    const cap = input.maxEmails ?? 100;
    const recipients = (users ?? []).slice(0, cap);

    for (const user of recipients) {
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
