import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { ALL_ROLES } from "@/lib/auth/permissions";
import { pushConfigured } from "@/lib/notify/push";

/** GET /api/notifications — the bell: latest 50, plus the unread count. */
export async function GET(req: NextRequest) {
  const guard = await requireRoles(req, ALL_ROLES);
  if (guard instanceof NextResponse) return guard;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("notifications")
    .select("id, kind, title, body, link, read_at, created_at")
    .eq("user_id", guard.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return jsonError("Could not load notifications.", 500);

  const rows = data ?? [];

  // The unread badge is counted over the whole table, not over the page just
  // returned: with more than 50 unread the bell used to stop at 50, and once the
  // newest 50 were read it showed 0 while older unread rows still existed.
  const { count: unread } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", guard.id)
    .is("read_at", null);

  return NextResponse.json(
    {
      notifications: rows,
      unread: unread ?? 0,
      pushConfigured: pushConfigured(),
    },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}

/** POST /api/notifications — mark one, several, or all as read. */
export async function POST(req: NextRequest) {
  const guard = await requireRoles(req, ALL_ROLES);
  if (guard instanceof NextResponse) return guard;

  const body = (await req.json().catch(() => ({}))) as { ids?: string[]; all?: boolean };
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();

  if (body.all) {
    const { error } = await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("user_id", guard.id)
      .is("read_at", null);
    if (error) return jsonError("Could not update notifications.", 500);
    return NextResponse.json({ ok: true });
  }

  if (!Array.isArray(body.ids) || body.ids.length === 0) {
    return jsonError("Pass ids[] or all: true.");
  }

  const { error } = await supabase
    .from("notifications")
    .update({ read_at: now })
    .eq("user_id", guard.id)
    .in("id", body.ids.slice(0, 200));

  if (error) return jsonError("Could not update notifications.", 500);
  return NextResponse.json({ ok: true });
}
