import Link from "next/link";
import { CheckCircle2, ShieldAlert } from "lucide-react";
import { verifyTranscriptToken } from "@/lib/auth/transcriptToken";

export const dynamic = "force-dynamic";

export default async function VerifyTranscriptPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token: rawToken = "" } = await searchParams;
  const token = typeof rawToken === "string" && rawToken.length <= 2000 ? rawToken : "";
  const result = token ? verifyTranscriptToken(token) : { valid: false };

  // CGPA is a 10-point score, not a percentage: the PDF transcript carries a
  // CGPA and no assessment mean, and printing it as "8.42%" misread a 10-point
  // average as a failing one. Render whichever the token actually carries.
  const meanPct = typeof result.payload?.meanAssessmentPct === "number" ? result.payload.meanAssessmentPct : null;
  const cgpa = typeof result.payload?.cgpa === "number" ? result.payload.cgpa : null;
  const publishedCount = result.payload?.publishedCount ?? 0;

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-12">
      <div className="editorial-card overflow-hidden">
        <div className="marq-masthead flex items-center justify-between px-7 py-5 text-white">
          <div className="flex items-center gap-3">
            <img src="/saiu-emblem.png" alt="Sai University" className="h-9 w-9 rounded-md bg-white p-1 object-contain" />
            <div className="leading-tight">
              <p className="font-serif text-base font-semibold">Sai University</p>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/70">Marq Ledger Verification</p>
            </div>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider ${
              result.valid && result.payload
                ? "bg-white/15 text-emerald-200"
                : "bg-white/15 text-red-200"
            }`}
          >
            {result.valid && result.payload ? "Verified" : "Unverified"}
          </span>
        </div>

        <div className="p-7 sm:p-8">
          {result.valid && result.payload ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sage/10 text-sage">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
                <div>
                  <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink">Authentic Marq Ledger</h1>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    HMAC-SHA256 cryptographic signature verified. No tampering has been detected since issuance.
                  </p>
                </div>
              </div>
              <dl className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-paper p-5 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-ink-muted">Student Name</dt>
                  <dd className="mt-1 text-sm font-semibold text-ink">{result.payload.studentName}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-ink-muted">PRN</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-ink">{result.payload.prn}</dd>
                </div>
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-ink-muted">School &amp; Semester</dt>
                  <dd className="mt-1 font-semibold text-ink">
                    {result.payload.schoolCode} · {result.payload.semester}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10.5px] uppercase tracking-wider text-ink-muted">
                    {meanPct !== null ? "Published Average" : "CGPA"}
                  </dt>
                  <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-sage">
                    {meanPct !== null
                      ? `${meanPct}% (${publishedCount} items)`
                      : cgpa !== null
                        ? `${cgpa.toFixed(2)} / 10`
                        : "Not recorded"}
                  </dd>
                </div>
                <div className="border-t border-line pt-3 sm:col-span-2">
                  <dt className="text-[10.5px] uppercase tracking-wider text-ink-muted">Issued Timestamp</dt>
                  <dd className="mt-1 font-mono text-ink">
                    {new Date(result.payload.issuedAt).toLocaleString()}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-crimson/10 text-crimson">
                <ShieldAlert className="h-5 w-5" />
              </span>
              <div>
                <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink">Verification Failed</h1>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                  This verification link is missing, expired, or has been altered. Only unmodified links generated by Marq pass verification.
                </p>
              </div>
            </div>
          )}

          <div className="mt-7 flex items-center justify-between border-t border-line pt-4">
            <Link href="/" className="text-xs font-semibold text-academic hover:underline">
              ← Return to Marq Portal
            </Link>
            <span className="font-mono text-[10px] text-ink-muted">HMAC-SHA256</span>
          </div>
        </div>
      </div>
    </main>
  );
}
