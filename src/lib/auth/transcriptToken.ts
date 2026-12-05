import crypto from "crypto";

export interface TranscriptPayload {
  prn: string;
  studentName: string;
  schoolCode: string;
  semester: string;
  publishedCount: number;
  /** CGPA on the 10-point scale. */
  cgpa: number | null;
  /** Mean of the student's assessment percentages — not a CGPA. */
  meanAssessmentPct: number | null;
  issuedAt: string;
  kind?: "transcript" | "gradecard";
  creditsEarned?: number;
}

function getSigningSecret(): string {
  const s = process.env.AUTH_PEPPER;
  if (s && s.length >= 16) return `transcript:${s}`;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_PEPPER required for transcript signing in production.");
  }
  return "transcript:marq-local-dev-pepper";
}

export function signTranscriptPayload(payload: TranscriptPayload): string {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

/** Five years: long enough for a printed transcript, short enough to expire. */
const TOKEN_TTL_MS = 5 * 365 * 24 * 60 * 60 * 1000;

export function verifyTranscriptToken(token: string): { valid: boolean; payload?: TranscriptPayload } {
  const parts = token.split(".");
  if (parts.length !== 2) return { valid: false };
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", getSigningSecret()).update(data).digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as TranscriptPayload;
    if (!parsed.prn || !parsed.studentName || !parsed.issuedAt) return { valid: false };

    // A verification link printed on a 2024 transcript must not still resolve in
    // 2030: an expired token is not evidence of anything.
    const issued = new Date(parsed.issuedAt).getTime();
    if (!Number.isFinite(issued) || Date.now() - issued > TOKEN_TTL_MS) {
      return { valid: false };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false };
  }
}
