import { NextResponse } from "next/server";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  const stamp = process.env.NEXT_PUBLIC_BUILD_STAMP ?? "dev";
  let db: "ok" | "unreachable" | "not-configured" = "not-configured";
  try {
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const { error } = await getSupabaseAdmin().from("schools").select("code", { count: "exact", head: true });
      db = error ? "unreachable" : "ok";
    }
  } catch {
    db = "unreachable";
  }

  return NextResponse.json(
    {
      status: "ok",
      service: "marq-saiu-portal",
      mode: isDemoMode() ? "demo" : "production",
      build: stamp,
      // Whether the database is reachable is an operational detail, not public.
      ok: db === "connected",
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
