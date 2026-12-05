# Marq remediation state

Last updated: 2026-12-06, commit `afbf3b1`.

Each scheduled run: pick the next unchecked item, fix it, run
`./node_modules/.bin/tsc --noEmit`, `NODE_OPTIONS=--jitless ./node_modules/.bin/tsx --test tests/*.test.ts`,
`NEXT_TELEMETRY_DISABLED=1 ./node_modules/.bin/next build`. **Push only if all three pass.**
Tick the box and update the commit hash when done.

## Policy decisions (settled — do not re-litigate)

- **Roles:** only an `admin` changes roles. `exam_cell` assigns nothing. (C-06, done)
- **Bootstrap:** the first account needs `MARQ_SETUP_TOKEN` from env. (C-07, done)
- **Upload:** atomic only — one path through `commit_marksheet`. No fallback writer. (C-03)
- **SGPA:** never fabricate. `semester_results.is_complete = false` and `sgpa = null` when the term is unfinished. (C-05, done)

## Criticals

- [x] C-01 service worker syntax — `8dd48b7`
- [x] C-02 cron fail-open — `8dd48b7`
- [x] C-04 missing `claimed_pending_email` column — `8dd48b7`, migration 021
- [x] C-05 snapshot SGPA null — `d08fe58`, migration 022
- [x] C-06 exam cell demotion — `d08fe58`
- [x] C-07 bootstrap TOCTOU — `d08fe58`
- [x] **C-03** upload/`commit_marksheet` regression — `c5a9259`. `pendingMarks` builder and the route-level placeholder student/enrolment inserts are gone; `commit_marksheet` is the only writer and its counts drive the summary. Migration **023** adds `theory_section`/`lab_section` to the placeholder insert (only the removed path set them) — **apply 023 to Supabase**.
- [x] **C-08** `PwaManager` crashes when `navigator.serviceWorker` is undefined — `c5a9259`. Read once into `sw`, `?.` on both listeners.
- [x] **C-09** admin publish button — `c5a9259`. Oversight roles now get the same camelCase `OfferingRow` (with enrolled/published/draft counts) as faculty, through one mapper.
- [x] **C-10** `GET /plan` IDOR and `POST /plan` deletes before validating — `afbf3b1`. GET resolves offering access before returning anything. POST checks every submitted assessment's workflow state first, then writes the new groups/assessments and only afterwards deletes the replaced groups, rolling back on any write failure.

## Highs (H-01 … H-24)

Read the handoff at `/scratch/input/Marq_Copilot_Remediation_Handoff_C07cedf.md`
for the evidence on each. Known ones:

- [x] H-04 plaintext OTP in `email_outbox.subject` — `afbf3b1`. Subject is now generic ("Your Marq verification code" / "Reset your Marq password"); the code lives in the body only.
- [x] H-05 withheld marks leak raw score and percentile — `afbf3b1`. `GET /api/student/marks` returns `score: null`/`pct: null` for withheld marks and never marks them counted; `GET /api/student/class-stats` drops withheld marks, so no percentile is derived from them.
- [ ] H-06 untrimmed `NEW.semester` bypasses freeze
- [ ] H-07 `guard_marks_attribution()` breaks `updated_by ON DELETE SET NULL`
- [ ] H-11 grouped scoring defects in `results.ts`
- [ ] H-12 `offeringData.ts` omits `assessment_groups`
- [ ] H-13 `/verify` renders CGPA as a percentage
- [ ] H-15 parser header substring hijacking
- [ ] H-16 14 of 23 GET routes omit `Cache-Control: no-store, private`
- [ ] H-17 push subscriptions survive logout

## Rules for the loop

1. One item per run, two at most. Small commits.
2. Never push with a failing check.
3. Never widen a change beyond the finding.
4. If an item needs a policy decision, mark it `BLOCKED: needs Chandra` and move on.
5. Append the commit hash next to each completed item.
