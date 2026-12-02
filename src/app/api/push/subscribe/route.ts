import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const subSchema = z.object({
  endpoint: z.string().url().refine((u) => {
    try {
      const p = new URL(u);
      if (p.protocol !== "https:") return false;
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

  // An endpoint belongs to the device that registered it. Refuse to reassign
  // one that already belongs to a different account.
  const { data: existing } = await supabase
    .from("push_subscriptions")
    .select("user_id")
    .eq("endpoint", parsed.data.endpoint)
    .maybeSingle();
  if (existing && existing.user_id !== user.id) {
    return NextResponse.json({ error: "This device is already registered to another account." }, { status: 409 });
  }

  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      user_id: user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth_key: parsed.data.keys.auth,
      user_agent: (req.headers.get("user-agent") || "").slice(0, 200),
    },
    { onConflict: "endpoint" }
  );

  if (error) {
    return NextResponse.json({ error: "Could not save push subscription." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
