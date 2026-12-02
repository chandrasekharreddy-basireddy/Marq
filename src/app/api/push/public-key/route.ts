import { NextResponse } from "next/server";

/** GET /api/push/public-key — the VAPID key the browser needs to subscribe. */
export async function GET() {
  const key = process.env.VAPID_PUBLIC_KEY || null;
  return NextResponse.json(
    { key, configured: Boolean(key && process.env.VAPID_PRIVATE_KEY) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
