# Marq remediation state

Last updated: 2026-12-06, commit `d08fe58`.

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
- [ ] **C-03** upload/`commit_marksheet` regression — `pendingMarks` is built then discarded (4 references remain in `upload/route.ts`). Remove the dead builder, keep only the RPC, and confirm placeholder creation happens inside the function.
- [ ] **C-08** `PwaManager` crashes when `navigator.serviceWorker` is undefined — guard the access.
- [ ] **C-09** admin publish button — partially done in `8dd48b7`; still need `faculty/courses/route.ts` to return camelCase `OfferingRow` for oversight roles instead of raw snake_case.
- [ ] **C-10** `GET /plan` IDOR and `POST /plan` deletes before validating — validate first, then delete, and check offering access on GET.

## Highs (H-01 … H-24)

Read the handoff at `/scratch/input/Marq_Copilot_Remediation_Handoff_C07cedf.md`
for the evidence on each. Known ones:

- [ ] H-04 plaintext OTP in `email_outbox.subject`
- [ ] H-05 withheld marks leak raw score and percentile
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
