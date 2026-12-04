# Marq v15 — workflow completed end to end

## Done in this pass

**Deadline enforcement (SRS item 3).** `submission_deadline` is now enforced, not
decorative: the upload commit refuses with 423 when any target assessment is past
its window and still in draft, and quick-edit refuses the same way. The exam cell
reopens by moving the assessment back to draft.

**Dean can reject (audit leftover).** The workflow row now offers the Dean both
**Approve** and **Reject** from `submitted`, and **Reject** from `approved`.
Faculty get **Reopen draft** on a rejected assessment, which closes the dead end
the audit found.

**Mixed weights (audit leftover).** When some assessments carry a weight and
others carry 0, the zero ones are now excluded instead of being weighted by their
maximum marks. That was quietly distorting every percentage in a mixed sheet.

**Withheld marks.** Excluded from the weighting like `exempt`, so a held-back
result neither scores zero nor deflates the grade.

**Brevo quota (audit leftover).** Publish caps itself at 100 emails per call, so
one large class cannot consume the day's allowance.

**Recheck dialog accessibility.** The sheet is now `role="dialog"`,
`aria-modal="true"`, labelled by its heading, and closes on Escape.

## Data reset for the test

The two quizzes are back at **draft** with a submission deadline 14 days out, and
their locked result snapshots are cleared. The workflow can now be walked from the
start.

## Verified

`tsc --noEmit` clean, `next build` clean, 23/23 tests.

## Still open

- Grade curves (`grade_curves.cutoffs_json`) are still not read by the results engine.
- Assessment pattern templates with per-department weights.
- Academic years and departments.
- MFA for staff, 30-minute idle timeout.
- Keyboard-navigable marks grid.
- CSP `unsafe-inline` → nonce.
- Test coverage for API routes, the publish snapshot and PDFs.
