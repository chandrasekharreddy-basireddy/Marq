# Marq v13 — Dean role, marks workflow, history and locked results

First block of the SRS blueprint. Timetable excluded.

## HOD is now Dean

Role renamed end to end: `users.role`, `staff_allowlist.assigned_role`, the
`assessment_transition_allowed()` function, the role union in the app, and every
label. The database constraint accepts
`student | ta | faculty | admin | dean | exam_cell`.

## Marks workflow (SRS item 1)

`assessments.workflow_state` with the chain the blueprint requires:

```
DRAFT --faculty--> SUBMITTED --Dean--> APPROVED --Exam Cell--> PUBLISHED
         <--recall--          <--reject--        <--unpublish--
```

- Faculty and TAs submit; they can recall before approval.
- The Dean (or admin) approves or rejects, scoped to their own school.
- Only the Exam Cell (or admin) publishes, unpublishes, or reopens.
- `POST /api/faculty/publish` takes an `action` and validates the transition
  against `assessment_transition_allowed()` — the same rule in SQL and in the API.
- Optimistic guard: the update only applies if the row is still in the state the
  caller saw, so two people cannot approve the same thing twice.
- The faculty portal shows one button for the step this person may take, and a
  read-only label ("With the Dean", "With the exam cell") otherwise.

## Locked results (SRS item 2)

Publishing now snapshots the outcome into `course_results` (percentage, grade,
grade points, credits, completeness) and `semester_results` (SGPA, credits
earned), stamped with who published and when. Later mark changes no longer move
a published SGPA.

`marks_history` is append-only and written by a trigger on every insert or update
of a mark: old score, new score, old status, new status, who changed it.

## Withheld marks (SRS item 5, partial)

`marks.attendance_status` accepts `withheld` alongside present/absent/exempt/pending,
so a result can be held back per student without deleting the mark.

## Deadlines (SRS item 3, partial)

`assessments.submission_deadline` exists and is returned by the marks feed. The
enforcement in the upload and quick-edit routes is the next step.

## Verified

`tsc --noEmit` clean, `next build` clean, 23/23 tests, migrations 009 and 010
applied to the live database (3 new tables, 7 new columns, 1 trigger, roles
renamed).

## Still to do

- Enforce `submission_deadline` in upload and quick-edit.
- Student summary reads the locked snapshots before recomputing.
- Assessment pattern templates with per-department weights.
- Academic years and departments.
- MFA for staff, 30-minute idle timeout.
- Keyboard-navigable marks grid.
