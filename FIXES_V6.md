# Marq v6 — the week 1-8 build

Everything from the roadmap except SSO and the timetable. This is what changed and how to use it.

---

## What was built

### Week 1-2 — the portal can finally be filled
| Feature | Where |
|---|---|
| Create courses | `POST /api/admin/courses`, Admin → Courses |
| Open offerings (section + semester + faculty) | `POST /api/admin/offerings`, Admin → Offerings |
| Reassign faculty / relabel a section | `PATCH /api/admin/offerings/[id]` |
| Delete an offering (blocked while frozen) | `DELETE /api/admin/offerings/[id]` |
| **Roster import** — upload a class list, preview, then commit | `POST /api/admin/offerings/[id]/roster` |
| **Blank marksheet template** — roster pre-filled | `GET /api/faculty/offerings/[id]/template` |

The roster importer reuses the same forgiving parser as the marks uploader, so PRN / Provisional No. / Application No. / Email / Name / Section are found in any column order. It matches existing students by any of the four IDs before creating a new row, never duplicates a PRN, and reports per-row errors instead of failing the whole file.

### Week 3 — real results
- `src/lib/academics/results.ts` computes course results, SGPA per semester, CGPA and the degree audit from published marks. Weightage is respected; when faculty never set a weightage, `max_marks` is used as the weight. Absent scores 0, exempt is excluded, in-progress work is never counted as earned.
- The hardcoded `8.67 / 9.83` degree audit is gone. `GET /api/student/summary` returns the real numbers, and the student's CGPA card now reads from it.
- `GET /api/faculty/offerings/[id]/export` produces the consolidated marksheet: one row per student, one column per assessment, total %, grade, complete/in-progress.

### Week 4 — attendance and class statistics
- Attendance uploads now compute `classes_held`, `classes_attended`, `attendance_pct` and `threshold_pct` at upload time, alongside the raw columns.
- `src/lib/academics/attendance.ts` implements the shortage maths: how many classes a student must attend to recover, or how many they can still miss.
- `GET /api/student/attendance` powers the new attendance panel with the 75% flag.
- `GET /api/student/class-stats` replaces the hardcoded `DEMO_CLASS_DISTRIBUTIONS`; the `< 5` privacy floor still applies.

### Week 5 — notifications, recheck deadlines, grade targets
- **Email + push + in-app now actually fire.** `notifyUsers()` writes a `notifications` row, sends Web Push to every registered device, and sends a Brevo email — all best-effort.
- Publishing an assessment notifies the enrolled students and sets `recheck_closes_at` (default 7 days, `RECHECK_WINDOW_DAYS` to change).
- `POST /api/student/recheck` refuses after the deadline (410) and writes a `recheck_events` timeline row; resolving a ticket writes the next event and notifies the student.
- The student's grade-target table shows the average needed on remaining work for O / A+ / A / B+ / B.
- The bell in the header (`NotificationBell`) reads the same table.

### Week 6-8 — documents, analytics, roles
- **PDFs**: `GET /api/student/transcript/pdf` and `?semester=Fall 2026` for a grade card. Every PDF carries a signed verification URL that resolves at `/verify`.
- **Faculty analytics**: `GET /api/faculty/offerings/[id]/analytics` — class mean/median, per-assessment histogram with mean/median/pass rate, and the at-risk list.
- **Roles**: `hod` (school-scoped oversight, can freeze semesters) and `exam_cell` (institution-wide oversight, roster import, staff allowlist). Both are read-only on marks.
- **Co-teaching**: `offering_faculty` lets any number of instructors own an offering. Every access check (`upload`, `publish`, `quick-edit`, `recheck`, `courses`) now goes through `resolveOfferingAccess`, so a co-teacher has exactly the owner's rights.

### Also fixed while in there
- Push endpoints can no longer be stolen: `/api/push/subscribe` refuses an endpoint registered to another account (409).
- The student "Enable notifications" button now performs a real VAPID subscription instead of only asking for permission.
- `npm run typecheck`, `npm test` (23 tests) and `npm run build` all pass.

---

## New environment variables

| Variable | Required | Notes |
|---|---|---|
| `VAPID_PUBLIC_KEY` | for push | generate with `npx web-push generate-vapid-keys` |
| `VAPID_PRIVATE_KEY` | for push | keep server-side only |
| `VAPID_SUBJECT` | optional | defaults to `mailto:registrar@saiuniversity.edu.in` |
| `RECHECK_WINDOW_DAYS` | optional | defaults to `7` |

Without VAPID keys everything still works; push is simply skipped and `/api/push/public-key` reports `configured: false`.

---

## Migration

`supabase/migrations/007_academic_workflows.sql` — already applied to the live project:

- adds `hod` / `exam_cell` to the role checks
- `offering_faculty` (co-teaching), backfilled from existing owners
- `classes_held`, `classes_attended`, `attendance_pct`, `threshold_pct` on `attendance_snapshots`
- `assessments.recheck_closes_at`, backfilled to publish time + 7 days
- `recheck_events` with one backfilled `submitted` event per existing ticket
- `notifications`

24 tables, all with RLS enabled and forced.

---

## Still open

- No SSO (excluded by request).
- No timetable (excluded by request).
- The HOD's school scoping is applied to offerings and the faculty course list; `admin/overview` still returns institution-wide counts to a HOD.
- Nothing in this build has been exercised against the live database yet — the schema is applied, but no route has run against it.
