import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getSessionUser, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const MAX_SUBSCRIPTIONS_PER_USER = 15;

const subSchema = z.object({
  endpoint: z.string().url().max(2000).refine((u) => {
    try {
      const p = new URL(u);
      if (p.protocol !== "https:") return false;
      if (p.port !== "" || p.username !== "" || p.password !== "") return false;
      return (
        ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(p.hostname) ||
        p.hostname.endsWith(".notify.windows.com") ||
        p.hostname.endsWith(".push.apple.com")
      );
    } catch { return false; }
  }, "Push endpoint must be an official HTTPS browser push service."),
  keys: z.object({
    p256dh: z.string().min(10).max(300),
    auth: z.string().min(10).max(200),
  }),
});

/** Endpoint-only payload for unsubscribing; the same URL shape is accepted. */
const deleteSchema = z.object({
  endpoint: z.string().url().max(2000),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true, message: "Web Push alert preference enabled (Demo Mode)." });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (!(await checkRateLimit(`pushsub:${user.id}`, 10, 600))) {
    return NextResponse.json({ error: "Too many subscription changes. Try again later." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = subSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid Web Push subscription payload." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();

  const { count: existingCount, error: countErr } = await supabase
    .from("push_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);
  if (countErr) {
    return NextResponse.json({ error: "Could not save push subscription." }, { status: 500 });
  }

  const userAgent = (req.headers.get("user-agent") || "").slice(0, 200);
  // Attempt atomic insert first so two accounts racing on the same endpoint
  // cannot overwrite each other's user_id via an unscoped upsert.
  const { error: insErr } = await supabase.from("push_subscriptions").insert({
    user_id: user.id,
    endpoint: parsed.data.endpoint,
    p256dh: parsed.data.keys.p256dh,
    auth_key: parsed.data.keys.auth,
    user_agent: userAgent,
  });

  if (insErr) {
    if (insErr.code === "23505") {
      // Only update if the row already belongs to this user; otherwise refuse.
      const { data: updated, error: updErr } = await supabase
        .from("push_subscriptions")
        .update({
          p256dh: parsed.data.keys.p256dh,
          auth_key: parsed.data.keys.auth,
          user_agent: userAgent,
        })
        .eq("endpoint", parsed.data.endpoint)
        .eq("user_id", user.id)
        .select("id");
      if (updErr) {
        return NextResponse.json({ error: "Could not save push subscription." }, { status: 500 });
      }
      if (!updated || updated.length === 0) {
        return NextResponse.json({ error: "This device is already registered to another account." }, { status: 409 });
      }
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Could not save push subscription." }, { status: 500 });
  }

  if ((existingCount ?? 0) >= MAX_SUBSCRIPTIONS_PER_USER) {
    // Undo the just-inserted row if the user exceeded their device limit.
    await supabase.from("push_subscriptions").delete().eq("endpoint", parsed.data.endpoint).eq("user_id", user.id);
    return NextResponse.json({ error: "Maximum registered devices reached. Sign out of unused devices first." }, { status: 429 });
  }

  return NextResponse.json({ ok: true });
}

/**
 * DELETE /api/push/subscribe — drop this device's subscription.
 *
 * Called on logout before the browser subscription is dropped. Without it the
 * row survives the session and the account keeps receiving pushes on a device
 * nobody is signed in to, and the next account on that device is refused with
 * a 409 because the endpoint still belongs to the old user.
 */
export async function DELETE(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (isDemoMode()) {
    return NextResponse.json({ ok: true, demo: true });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid push endpoint is required." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  // Scoped to the caller: one account cannot unregister another's device.
  const { error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", parsed.data.endpoint)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: "Could not remove push subscription." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
