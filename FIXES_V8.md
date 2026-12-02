# Marq v8 — production data, no placeholders

## Dummy data removed

The portals used to render demo rows in production. Every one of them now reads
real data or shows an honest empty state.

| Screen | Was | Now |
|---|---|---|
| Admin · KPI cards | `412 users / 386 students / 14 emails` | Live counts, `—` until they arrive |
| Admin · At-Risk Radar | Two hard-coded students | `admin_at_risk()` SQL function over published marks |
| Admin · Audit Trail | `DEMO_AUDIT_LOGS` | `security_audit_logs`, newest 40 |
| Admin · Semester list | Two hard-coded semesters | `semesters` table |
| Faculty · course cards | `DEMO_OFFERINGS` (4 fake courses) | Offerings the user actually teaches, with enrolment counts |
| Faculty · publish/quick-edit list | `DEMO_MARKS` | `GET /api/faculty/offerings/[id]/marks` |
| Faculty · recheck queue | `DEMO_RECHECKS` | `GET /api/faculty/rechecks` |
| Faculty · grading curve | `DEMO_COURSE_TOTALS` (19 made-up scores) | The real class distribution |
| Student · identity strip | `DEMO_USERS.student` | Skeleton until the profile loads |

Demo data still exists, but only when `isDemoMode()` is true — local `npm run dev`
with no database. On Vercel it is hard-blocked.

New: `supabase/migrations/008_admin_oversight.sql` (`admin_at_risk`), and two
endpoints: `/api/faculty/offers/[id]/marks`, `/api/faculty/rechecks`.

## A picture, finally

`/public/campus-hero.jpg` still does not exist, so the sign-in panel used to show
an empty gradient. It now falls back to the university's own emblem on the brand
gradient, with "Sai University, Chennai · One Hub Road · Paiyanur · OMR". Drop the
campus photograph in at that path and it replaces the emblem automatically — no
code change, `onLoad` flips the panel.

## Build stamp

`Marq v7 · <stamp>` sits at the bottom of the sidebar, stamped by the build
script (`NEXT_PUBLIC_BUILD_STAMP=$(date -u +%Y%m%d-%H%M)`). If a deploy looks
unchanged, read that line first: it tells you whether the new build is live.

## Verified

- `tsc --noEmit` clean, `next build` clean, 23/23 tests.
- Rendered the portals with demo mode **off** and no database: KPI cards show `—`,
  the radar says "No students are flagged", the course list says "No offerings are
  assigned to you yet", and the overview failure surfaces as a message instead of
  invented numbers. No page errors.
- Sign-in panel checked at 1440×900 and 390×844 in both modes.
