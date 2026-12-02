import { NextResponse } from "next/server";
import { isDemoMode } from "@/lib/db/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      service: "marq-saiu-portal",
      mode: isDemoMode() ? "demo" : "production",
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
