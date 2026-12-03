# Marq v11 — audit fixes (from the Gemini report on b617f1c)

## Fixed

**P0-1 · Signup could claim a roster row before the email was verified.**
Roster linking moved out of `/api/auth/signup` into `/api/auth/verify-otp`, after
the OTP proves the address. The new `src/lib/auth/rosterLink.ts` validates the PRN
against `/^[A-Z0-9_-]{3,40}$/` and looks rows up with three separate `.eq()` calls
— the `.or(\`prn.eq.${prn}\`)` string interpolation is gone, so a PRN can no
longer inject PostgREST filter syntax. A row owned by another account, or carrying
a different email, is skipped.

**P0-2 · Exam cell could grant itself admin.** `/api/admin/staff` now allows only
an `admin` to assign `admin`/`hod`/`exam_cell`, and nobody may change their own
role. The Zod enum accepts the oversight roles that migration 007 added.

**P0-3 · React 19 peer conflict.** `lucide-react` upgraded to 1.86.0; the lockfile
regenerated, so `npm install` no longer fails on Vercel.

**P0-4 · Quick-edit always 400.** `loadMarks` now selects `marks.id` and
`MarkCell` carries `markId`; the faculty marks route returns the real UUID instead
of the fabricated `assessmentId:studentId`.

**P0-5 · Co-teaching list empty (PGRST201).** `offering_faculty` has two foreign
keys to `users` (`user_id`, `added_by`), so a bare `users!inner(...)` is ambiguous.
Both embeds now name the constraint: `users!offering_faculty_user_id_fkey`.

**P0-6 · Roster import rejected clean files.** `parseMarksheetBuffer` gained
`{ allowZeroAssessments }`; the roster route uses it, so a sheet with identity
columns only no longer throws.

**P0-7 · Failed courses earned credits.** `creditsEarned` now excludes grade
points of 0 (F) in both the semester and the degree audit.

**P0-8 · Rechecks lost their context.** `/api/student/marks` joins the ticket's
mark → assessment → course and returns camelCase rows with `courseCode`,
`assessmentTitle` and `facultyResponse`.

**P1-2 · Claim endpoint.** Rate limited to 5 attempts per 10 minutes per account,
strict PRN pattern, and three `.eq()` lookups instead of `.or()`.

**P1-4 · The notification bell returned 403 for everyone.** `requireRoles(req, [])`
became `requireRoles(req, ALL_ROLES)`.

**P1-5 · `recheck_events.event` violated its CHECK.** `under_review` is mapped to
the allowed `viewed` value.

**P1-6 · pdfkit in the serverless bundle.** `outputFileTracingIncludes` ships
`pdfkit/js/data/**`, and the document stream now rejects on error instead of
hanging the request.

**P1-7 · Attendance clamp.** Already clamped in `parseAttendanceNumbers`; verified
rather than changed.

**P1-8 · Windows build.** The `$(date ...)` shell substitution is gone from
`package.json`; the stamp is computed in `next.config.mjs`.

**P1-9 · UI regressions (partial).** Mobile nav `bg-white/95` → `bg-surface/95`;
the diff baseline no longer keys every row to one hardcoded PRN.

## Still open

- P0-9: offline cold launch — the worker returns a 503 page instead of a cached shell.
- P1-1: cross-school `hod` scoping and the blank hod/exam_cell workspace.
- P1-3: Brevo daily-quota bypass and serial email sends during publish.
- P1-9 remainder: NotificationBell hidden below 1024px, unlayered `.theme-toggle`,
  duplicate React key, TA recheck buttons.
- All Medium/Low: CSV formula injection, class-stats opt-in, provisional SGPA,
  parser edge cases, PDF wrapping, error-message leakage, CSP tightening.
