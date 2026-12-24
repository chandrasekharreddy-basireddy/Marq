import { NextResponse } from "next/server";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { reportServerError } from "@/lib/observability/sentry";

export const dynamic = "force-dynamic";

export async function GET() {
  const stamp = process.env.NEXT_PUBLIC_BUILD_STAMP ?? "dev";
  let db: "ok" | "unreachable" | "not-configured" = "not-configured";
  try {
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      const { error } = await getSupabaseAdmin().from("schools").select("code", { count: "exact", head: true });
      if (error) {
        reportServerError(error, { area: "health", operation: "db_probe" });
        db = "unreachable";
      } else {
        db = "ok";
      }
    }
  } catch (err) {
    reportServerError(err, { area: "health", operation: "db_probe_throw" });
    db = "unreachable";
  }

  const demo = isDemoMode();
  const healthy = demo || db === "ok";
  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      service: "marq-saiu-portal",
      build: stamp,
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store, private" } }
  );
}
