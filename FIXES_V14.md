# Marq v14 — multi-agent orchestration audit

Three auditors ran in parallel against the source at v13: server auth/RBAC,
schema and data integrity, and the React client. They returned 24 findings.
Below is what each one was and what happened to it.

## Security (8)

| # | Finding | Fix |
|---|---|---|
| 1 | `claim` let any student bind an unclaimed row by guessing a sequential PRN | A row with no email can no longer be claimed; the email must match the account |
| 2 | CSRF allowlist trusted client-supplied `x-forwarded-host` | Dropped in production; only `APP_URL` and (outside prod) `Host` are accepted |
| 3 | A Dean read every school's recheck tickets | Dean scoped to their own school; no school means an empty list |
| 4 | A Dean with no `school_code` fell through to every offering | Fails closed with a 403 |
| 5 | Email fallback in `studentData` could resolve another user's row | Lookup now requires `user_id IS NULL` |
| 6 | `getClientIp` trusted `cf-connecting-ip` / `x-real-ip` | Only the platform-set `x-vercel-forwarded-for` is used |
| 7 | Quick-edit could rewrite a published mark | Refused once the assessment is submitted, approved or published |
| 8 | Upload had no rate limit | 20 uploads per minute per account |

## Data integrity (8)

| # | Finding | Fix |
|---|---|---|
| 1 | **Publish snapshot wrote `credits: 0`**, so every locked SGPA was null | Uses the real offering via `loadOffering()` |
| 2 | No edge out of `rejected`, and rejection forced `status = draft` | `rejected → draft` added; `status` is no longer touched on reject |
| 3 | API allowed `submitted → rejected`, the SQL gate did not | Migration 011 aligns both |
| 4 | Quick-edit ignored the workflow state | Same fix as security #7 |
| 5 | `withheld` missing from the results type | Added and excluded from the weighting like `exempt` |
| 6 | Loaders swallowed query errors and returned `[]` | `loadAssessments` now throws so the snapshot aborts instead of locking zeros |
| 7 | Roster import wrote one section into theory *and* lab | Each column written only for its own `section_kind` |
| 8 | `grade_curves` was never read | **Not fixed** — needs a cutoffs loader; see below |

## Client (8)

| # | Finding | Fix |
|---|---|---|
| 1 | "Keep Same" recheck button was live for TAs | Disabled, with a title |
| 2 | Mobile bottom nav hard-coded `bg-white/95` | `bg-surface/95` |
| 3 | Upload handlers skipped the demo guard and POSTed for real | Early return with a message |
| 4 | Notification bell hard-coded `text-slate-300` | `text-ink-muted` |
| 5 | A rejected recheck said nothing | Shows the server's message |
| 6 | Demo role chip was unreadable in dark mode | `bg-academic text-white` |
| 7 | `fetchSession` ignored `res.ok` and silently signed the user out | 5xx now surfaces an error instead of bouncing to sign-in |
| 8 | Recheck sheet had no dialog semantics or label | **Not fixed** — see below |

## Deliberately left

- **Grade curves not read.** Wiring `grade_curves.cutoffs_json` into `loadOffering`
  changes every computed grade in the system. It needs a migration of the cutoffs
  data and a test against real marks before it can be switched on.
- **Recheck dialog accessibility.** Turning a bare `fixed inset-0` div into a
  proper focus-trapped dialog is a component rewrite, not a one-line fix; it
  should be done with a screen reader in the loop.
- **Migration 011 vs. the API on `approved → rejected`.** The API lets a Dean
  reject an approved assessment; the SQL gate now allows it too, but nothing in
  the UI offers that button yet.

## Verified

`tsc --noEmit` clean, `next build` clean, 23/23 tests, migration 011 applied and
the gate confirmed in the database (`rejected→draft` allowed, `submitted→rejected`
allowed for a Dean, `approved→published` refused for faculty).
