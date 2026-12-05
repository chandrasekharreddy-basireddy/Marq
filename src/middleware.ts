import { NextRequest, NextResponse } from "next/server";

/**
 * Rejects oversized request bodies before any route parses them.
 *
 * Every API route calls `req.json()` unbounded, so a 200 MB body is buffered and
 * parsed in memory before validation ever runs. That is the cheap denial of
 * service the audit flagged, and it is not something zod can fix — the damage
 * happens before zod sees the payload.
 *
 * Uploads are exempt: they are multipart and already capped at 5 MB per file
 * inside their own route.
 */
const MAX_JSON_BYTES = 1_000_000; // 1 MB

export function middleware(req: NextRequest) {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return NextResponse.next();

  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) return NextResponse.next();

  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_JSON_BYTES) {
    return NextResponse.json(
      { error: "Request body too large." },
      { status: 413 }
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
