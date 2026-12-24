import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { generateSessionToken, hashSecretToken } from "@/lib/auth/crypto";

export type UserRole = "student" | "ta" | "faculty" | "admin" | "dean" | "exam_cell";

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  schoolCode: string | null;
  emailVerified: boolean;
}

const SESSION_DURATION_SECONDS = 60 * 60 * 24 * 7; // 7 days

export function getSessionCookieName(): string {
  return process.env.NODE_ENV === "production" ? "__Host-marq_session" : "marq_session";
}

export function getClientIp(req: NextRequest): string {
  // Only platform-set values: cf-connecting-ip and x-real-ip are spoofable and
  // let a caller rotate the rate-limit bucket.
  const vercelIp = req.headers.get("x-vercel-forwarded-for");
  if (vercelIp) return vercelIp.split(",")[0].trim().slice(0, 64);
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    return (parts[parts.length - 1] || "unknown").slice(0, 64);
  }
  return "unknown";
}

export function verifyCsrfOrigin(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;

  const allowed = new Set<string>();
  if (process.env.APP_URL) {
    try { allowed.add(new URL(process.env.APP_URL).origin); } catch {}
  }
  // Same-origin is the correct test for CSRF: the request's own Host header is
  // set by the platform, not the client, so a preview deployment works without
  // APP_URL being correct, and a cross-site form still fails.
  const host = req.headers.get("host");
  if (host) {
    const proto = req.headers.get("x-forwarded-proto") || (process.env.NODE_ENV === "production" ? "https" : "http");
    allowed.add(`${proto}://${host}`);
    allowed.add(`https://${host}`);
  }

  const origin = req.headers.get("origin");
  if (origin) {
    try { return allowed.has(new URL(origin).origin); } catch { return false; }
  }
  const referer = req.headers.get("referer");
  if (referer) {
    try { return allowed.has(new URL(referer).origin); } catch { return false; }
  }
  return req.headers.get("sec-fetch-site") === "same-origin";
}

export async function checkRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("check_rate_limit", {
    p_bucket_key: bucketKey,
    p_max_hits: maxHits,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    return process.env.NODE_ENV !== "production";
  }
  return Boolean(data);
}

export async function createSessionCookie(
  res: NextResponse,
  userId: string,
  req: NextRequest
): Promise<void> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSecretToken(rawToken, "session");
  const expiresAt = new Date(Date.now() + SESSION_DURATION_SECONDS * 1000).toISOString();

  const supabase = getSupabaseAdmin();
  const { error: sessErr } = await supabase.from("user_sessions").insert({
    user_id: userId,
    token_hash: tokenHash,
    user_agent: (req.headers.get("user-agent") || "").slice(0, 250),
    ip_address: getClientIp(req),
    expires_at: expiresAt,
  });
  if (sessErr) throw new Error("Failed to persist user session.");

  res.cookies.set(getSessionCookieName(), rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DURATION_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(getSessionCookieName(), "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(getSessionCookieName())?.value;
  if (!rawToken || rawToken.length < 20) return null;

  const tokenHash = hashSecretToken(rawToken, "session");
  const supabase = getSupabaseAdmin();

  const { data: sessionRow } = await supabase
    .from("user_sessions")
    .select("id, user_id, expires_at, revoked_at")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (!sessionRow) return null;
  if (new Date(sessionRow.expires_at).getTime() < Date.now()) {
    await supabase
      .from("user_sessions")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", sessionRow.id);
    return null;
  }

  const { data: userRow } = await supabase
    .from("users")
    .select("id, email, full_name, role, school_code, email_verified, is_active")
    .eq("id", sessionRow.user_id)
    .maybeSingle();

  if (!userRow || !userRow.is_active || !userRow.email_verified) return null;

  void supabase
    .from("user_sessions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", sessionRow.id)
    .then(() => {});

  return {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.full_name,
    role: userRow.role as UserRole,
    schoolCode: userRow.school_code,
    emailVerified: userRow.email_verified,
  };
}

export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(getSessionCookieName())?.value;
  if (!rawToken) return;
  const tokenHash = hashSecretToken(rawToken, "session");
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("user_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", tokenHash);
  if (error) {
    throw new Error("Failed to revoke current session.");
  }
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("user_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("revoked_at", null);
  if (error) {
    throw new Error("Failed to revoke user sessions.");
  }
}

export async function logSecurityEvent(
  actorUserId: string | null,
  eventType: string,
  targetRef: string | null,
  ipAddress: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    await supabase.from("security_audit_logs").insert({
      actor_user_id: actorUserId,
      event_type: eventType,
      target_ref: targetRef,
      ip_address: ipAddress,
      metadata: metadata as NonNullable<import("@/lib/db/database.types").Json>,
    });
  } catch {
    // Audit logging should never crash primary auth response
  }
}
