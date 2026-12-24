import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/db/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json(
      { demoMode: true, user: null },
      { headers: { "Cache-Control": "no-store, private" } }
    );
  }
  const user = await getSessionUser();
  return NextResponse.json(
    { demoMode: false, user },
    { headers: { "Cache-Control": "no-store, private" } }
  );
}
