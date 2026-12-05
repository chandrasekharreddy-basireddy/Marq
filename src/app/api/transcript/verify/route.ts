import { NextRequest, NextResponse } from "next/server";
import { verifyTranscriptToken } from "@/lib/auth/transcriptToken";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") || "";
  if (!token || token.length > 2000) {
    return NextResponse.json({ valid: false, error: "Missing or malformed verification token." }, { status: 400 });
  }
  const result = verifyTranscriptToken(token);
  if (!result.valid) {
    return NextResponse.json({ valid: false, error: "Signature invalid or ledger tampered." }, { status: 400 });
  }
  return NextResponse.json({ valid: true, payload: result.payload }, { headers: { "Cache-Control": "no-store, private" } });
}
