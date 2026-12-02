# Marq — Double Bug & Security Vulnerability Audit Report

Every file in **Marq** underwent two full independent verification passes prior to packaging.

## Audit Pass 1 — Functional, TypeScript, Parser & Build Verification
- **Strict TypeScript (`tsc --noEmit`)**: Verified zero type errors across all 14 API routes, auth/crypto libraries, SheetJS parser, and React components.
- **Automated Test Suite (`npm test`)**: 6/6 test groups passing covering SaiU subdomain & root email validation, lookalike/homoglyph rejection, `scrypt` password hashing & constant-time verification, CSPRNG OTP generation & domain-scoped HMAC hashing, `ABSENT` vs `0` vs `EXEMPT` vs decimal score parsing, and all 5 synthetic Batch 2029 `.xlsx` marksheets.
- **Production Build (`next build`)**: Verified Next.js `14.2.35` (upgraded from `14.2.15` to eliminate known framework CVEs) builds cleanly with zero warnings.

## Audit Pass 2 — Deep Security & Vulnerability Hunt (Findings & Fixes)
| # | Severity | Finding | Root Cause & Fix Applied |
|---|---|---|---|
| 1 | **High** | Unauthenticated upload CPU-DoS on `/api/faculty/upload` | Preview mode (`commit=false`) parsed uploaded Excel buffers before verifying session/RBAC. Moved `getSessionUser()` + `faculty`/`admin` check BEFORE `req.formData()` and SheetJS parsing in live mode. |
| 2 | **Medium** | PostgREST `.or()` string interpolation in Student APIs | `student/marks` and `student/recheck` interpolated `user.email` into `.or(...)`. Replaced with strict parameterized `.eq("user_id", ...)` followed by `.eq("email", ...)` fallback. |
| 3 | **Medium** | Rate limiter off-by-one in `002_rls_and_security.sql` | Initial `INSERT` set `hit_count = 1` and incremented again on the first call. Corrected initial value to `0` so `p_max_hits` is enforced with exact precision. |
| 4 | **Medium** | Live-mode UI wiring gaps | Wired `StudentPortal` identity strip to live fetched `student` record, wired `FacultyPortal` Publish toggle to `POST /api/faculty/publish`, and added a **"Sign Out All Devices"** button in `MarqApp`. |
| 5 | **Low** | Build font fallback metric warning | Added `adjustFontFallback: false` to `Newsreader` in `src/app/layout.tsx` for a completely clean production build. |

## Security Controls Verified Active
- **Default-Deny RLS**: `ENABLE` + `FORCE ROW LEVEL SECURITY` and `REVOKE ALL FROM anon, authenticated` on every table in `public`.
- **Atomic OTP Consumption**: `verify_and_consume_otp` uses `FOR UPDATE` row locking, 10-minute expiry, max 5 failed guesses, and single-use marking to eliminate TOCTOU race conditions.
- **Session & CSRF Protection**: `__Host-marq_session` HttpOnly/Secure/SameSite=Lax cookies, origin verification on all mutating routes, 5-attempt login lockout (15m), and full session revocation on password reset.
- **Zero Shared-Device PWA Leakage**: `/sw.js` explicitly bypasses `/api/*`; offline published marks live in user-scoped `IndexedDB` and are wiped on logout.

## V2 Power Features Audit (Pass 1 + Pass 2)
- **Automated Tests**: 9/9 test groups passing (`tests/auth-and-parser.test.ts` + `tests/v2-features.test.ts`).
- **Semester Freeze Enforcement (`423 Locked`)**: Verified server-side lock checks across `/api/faculty/upload`, `/api/faculty/publish`, `/api/faculty/marks/quick-edit`, and `/api/faculty/recheck`.
- **Anonymous Class Stats Privacy Floor**: `computeAnonymousClassStats` strictly returns `null` when class size `< 5`, preventing de-anonymization in small seminars.
- **Web Push Endpoint Validation**: `/api/push/subscribe` requires authenticated session, CSRF origin match, and strict `https://` endpoint URL validation.
- **In-Place Recheck & Quick-Edit Integrity**: Enforces `score <= max_marks`, offering ownership check (`faculty_user_id === user.id`), and immutable `previous_score -> updated_score` logging in `security_audit_logs`.

## V3 Power Features Audit (Pass 1 + Pass 2)
- **Automated Tests**: 13/13 test groups passing across Auth, SheetJS, Attendance Pass-Through, V2, and V3 suites.
- **TA Role Least-Privilege Isolation**: TAs (`role === 'ta'`) can upload drafts ONLY to offerings explicitly mapped in `offering_tas`; `/api/faculty/publish`, `/api/faculty/recheck`, and `/api/faculty/marks/quick-edit` remain strictly locked to `faculty` and `admin`.
- **Tamper-Proof Transcript Verification**: HMAC-SHA256 signed tokens verified with `crypto.timingSafeEqual` on `/verify` and `/api/transcript/verify`; exposes only the signed summary fields with zero database leakage.
