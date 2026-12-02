# Marq v9 — why the student account sat on "Loading your ledger…"

## The bug

`/api/student/marks` returns `{ student: null }` when the signed-in account has no
row in `students`. The portal only set the profile when that field was present,
and v8 added a guard that rendered a skeleton while the profile was null — so a
student with no linked roster row spun forever.

## Why that account had no roster row

The roster import carried PRN and name but **no email** (90 of 91 rows). Signup
looked the roster up by email only, then tried to `insert` a new student row with
the PRN the student typed. That PRN already existed, so the insert hit the unique
constraint, the error was ignored, and the account ended up linked to nothing.

## The fixes

1. **Signup links before inserting.** It now matches the roster by PRN (then
   provisional, then application, then email) and attaches `user_id`, instead of
   creating a duplicate row. If an insert still fails it is logged as
   `SIGNUP_STUDENT_ROW_FAILED` and the account is created anyway.
2. **`POST /api/student/claim`** — a student whose record was never linked enters
   their PRN once and claims the row. It refuses if the row belongs to another
   account, if the stored email differs, or if the account is already linked.
   Every attempt is written to `security_audit_logs`.
3. **The portal no longer waits on an optional field.** Loading is bounded: a
   12-second watchdog turns it into an error with a retry. Three explicit states —
   `loading`, `missing` (with the PRN claim form), `error` (with the server's
   message and Try again). The identity strip shows placeholders instead of
   blocking the page.

## Verified

Rendered the real component with `/api/student/marks` intercepted at three
responses, at 390×844:

| Response | Screen |
|---|---|
| `{ student: null }` | "Your account is not linked to a student record yet" + PRN field + Link my record |
| `500 { error }` | "Could not load your ledger — Could not load marks." + Try again |
| `{ student, marks: [] }` | Full ledger, "No published results yet" |

No state spins. `tsc` clean, `npm run build` clean, 23/23 tests.

## Data repaired

`vishal.b-29@scds.saiuniversity.edu.in` is now linked to roster row PRN
`250200300` (Belum Vishal Reddy), enrolled in CDS104. The ledger will be empty
until marks are published for that offering — that is correct, not a bug.
