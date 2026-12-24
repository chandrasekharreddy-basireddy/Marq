/* web-push is loaded lazily because it is only needed when a device subscribes. */
// web-push is CommonJS (export =); webpack rejects a default import of it.
const webpush = require("web-push") as typeof import("web-push");
import { getSupabaseAdmin } from "@/lib/db/supabase";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
}

export interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
}

let configured: boolean | null = null;

export function pushConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

function ensureVapid(): boolean {
  if (configured !== null) return configured;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:registrar@saiuniversity.edu.in";
  if (!publicKey || !privateKey) {
    configured = false;
    return false;
  }
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
  } catch {
    configured = false;
  }
  return configured;
}

/**
 * Sends one notification to every device a user has registered.
 * Dead endpoints (404/410) are removed so the table does not grow forever.
 */
export async function sendPushToSubscriptions(
  subscriptions: StoredSubscription[],
  payload: PushPayload
): Promise<{ sent: number; removed: number }> {
  if (subscriptions.length === 0) return { sent: 0, removed: 0 };
  if (!ensureVapid()) return { sent: 0, removed: 0 };

  const supabase = getSupabaseAdmin();
  const body = JSON.stringify(payload);
  let sent = 0;
  const dead: string[] = [];

  const PUSH_CONCURRENCY = 25;
  for (let i = 0; i < subscriptions.length; i += PUSH_CONCURRENCY) {
    const batch = subscriptions.slice(i, i + PUSH_CONCURRENCY);
    await Promise.all(
      batch.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
            body,
            { TTL: 60 * 60 * 24 }
          );
          sent++;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) dead.push(sub.id);
        }
      })
    );
  }

  const DELETE_CHUNK = 100;
  for (let i = 0; i < dead.length; i += DELETE_CHUNK) {
    await supabase.from("push_subscriptions").delete().in("id", dead.slice(i, i + DELETE_CHUNK));
  }
  return { sent, removed: dead.length };
}
