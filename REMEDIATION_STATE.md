# Marq remediation state

Last updated: 2026-12-06, commit `5fbf166`.

Note: the handoff at `/scratch/input/Marq_Copilot_Remediation_Handoff_C07cedf.md`
was not present in the last run's environment (empty sandbox, nothing in
`/scratch/saved`), so the unticked items below were found by auditing the code
for the same defect families. They are recorded as H-25 … H-27 so they cannot
collide with a handoff id.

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
- [x] H-06 untrimmed `NEW.semester` bypasses freeze — `9899359`, migration **024**. `ensure_semester_exists()` now writes `trim(NEW.semester)` back into the offering, 024 merges whitespace-variant `semesters` rows (a lock on any variant wins) and repoints offerings, and the four lookups that compared the raw column (`admin/offerings/[id]`, its `roster`, `faculty/offerings/[id]/plan`, `faculty/publish`) trim first. **Apply 024 to Supabase.**
- [x] H-07 `guard_marks_attribution()` breaks `updated_by ON DELETE SET NULL` — `9899359`, migration **025**. A null `updated_by` is now allowed only on an UPDATE that changed nothing but the attribution, which is exactly what the FK action does; inserts and real edits with a null are still refused. **Apply 025 to Supabase.**
- [x] H-11 grouped scoring defects in `results.ts` — `9899359`. The grouped result is a real `CourseResult` now (`marks`, `gradedAssessments`, `totalAssessments`, honest `completedWeight`/`remainingWeight`) — without the counts a grouped course never reached `provisionalSgpa`. A group counts as complete only when every assessment in it is graded, a best-of-N group is averaged over the slots actually filled, `assessedWeightPct` is the graded share rather than the whole plan, an unweighted group blocks completion instead of vanishing from the denominator, and group weight/best-of are read from any member, not only the first. Covered by `tests/grouped-scoring.test.ts`.
- [x] **H-12** `offeringData.ts` omits `assessment_groups` — `bbf77f4`. `loadAssessments` now embeds the group (`group_id`, `assessment_groups(name, weight_pct, best_of_n)`, with `weight_pct` coerced from NUMERIC) and `buildResultCourses` copies `groupId`/`groupName`/`groupWeightPct`/`groupBestOf` onto every `ResultMark`, so a planned course is scored by its group weights instead of falling through to flat scoring out of the raw maxima.
- [x] **H-13** `/verify` renders CGPA as a percentage — `bbf77f4`. The page read `meanAssessmentPct ?? cgpa` and appended `%`, so a PDF transcript (which carries a 10-point CGPA and no assessment mean) verified as e.g. "8.42%". It now shows the assessment mean with its item count when the token has one, otherwise `CGPA 8.42 / 10`, and "Not recorded" when the token carries neither.
- [x] **H-15** parser header substring hijacking — `bbf77f4`. Alias matching is whole-word (`aliasHit` / `headerAliasMatch` in `sheetParser.ts`, reused by `attendanceParser.ts`), so a column called "Second Quiz (10)" no longer matches the `sec` alias and becomes an assessment. A header that states its own maximum is always an assessment column, so "Group Project (20)" and "Application of Concepts (15)" keep their marks instead of being swallowed by the `group` / `application` aliases. Covered by a new test in `tests/auth-and-parser.test.ts`; "Lab Sec", "ETA Group" and the five sample marksheets parse exactly as before.
- [x] **H-16** 14 of 23 GET routes omitted `Cache-Control: no-store, private` — `e8594bc`. Every one of the 23 GET handlers now sends it. The eleven JSON routes that set no header on success (admin `courses`, `offerings`, `offerings/[id]/faculty`, `structure`; `cron/drain-email`; faculty `analytics`, `plan`; `notifications`; student `attendance`, `summary`; `transcript/verify`) now do; the three file routes (`export`, `template`, `student/transcript/pdf`) that carried a bare `no-store` now send `no-store, private` like the rest. Error responses keep their own shape — the header guards the payload, and a guard rejection carries no data.
- [x] **H-17** push subscriptions survive logout — `e8594bc`. `DELETE /api/push/subscribe` takes `{ endpoint }`, CSRF-checked, and deletes the row scoped to the caller's `user_id`, so one account cannot unregister another's device. `MarqApp.handleLogout` calls it before `sub.unsubscribe()` (skipped in demo mode), because dropping the browser subscription alone left the row pushing to a signed-out device and made the next account on that device fail the subscribe with a 409. `POST /api/auth/logout-all` also deletes every subscription for the user — no session survives that call, so no subscription should either.

## Known, not yet scheduled

- None recorded. The flat `assessedWeightPct` item that used to sit here is
  fixed below as H-25.

## Found by audit (handoff unavailable)

- [x] **H-25** the flat path's `assessedWeightPct` reported the whole plan weight — `dafb8cb`. Same defect H-11 fixed for the grouped path: a course with one of four assessments graded read "100% of the course assessed so far" on the student dashboard. It is now the graded share, `completedWeight / totalWeight`, so 25 of 100 reads 25. Computed as a ratio rather than a raw sum because when no weightage is set the weights fall back to raw maxima (10 + 30 = 40, not 100) — the old sum would have read 40% for a fully graded course. Covered by assertions in `tests/v4-workflows.test.ts`.
- [x] **H-26** a withheld score came back through `/api/student/summary` and the transcript PDF — `dafb8cb`. H-05 masked the score in `/api/student/marks`, but the shared `loadStudentCourses` loader — which also feeds `summary`, `transcript/pdf` and `transcript/sign` — copied `marks.score` straight through for a `withheld` row, and `summary` serialises `marks` per course. The loader now nulls the score of a withheld mark and keeps `attendanceStatus: "withheld"`, so the weight stays open, the course still cannot complete, and the number is gone from every consumer at once. A new test pins the arithmetic (weighted open, `pct` excludes it, grade `I`).
- [x] **H-27** `POST /api/transcript/sign` stamped every token with a hardcoded `semester: "Fall 2026"` and `cgpa: null` — `dafb8cb`. A student in Spring 2027 got a token naming Fall 2026, and `/verify` had no CGPA to show because the field was always null. The route now builds the student's results with `loadStudentCourses` + `buildStudentResults` and signs the newest semester and the real CGPA; a student with no published results gets `409 No published results yet` instead of a signed token describing a term that does not exist. `meanAssessmentPct` and `publishedCount` still come from the same published-and-present filter as before.
- [x] **H-28** the student recheck cap ran before the student was resolved — `d117264`. `POST /api/student/recheck` counted open tickets straight after the `user_id` lookup and only fell back to `students.email` afterwards, so a student row not yet linked to a user (the `claimed_pending_email` path) skipped the three-ticket cap entirely and could open unlimited tickets. The email fallback now runs first (lowercased, as everywhere else) and the cap runs after it. The same block also never implemented the "one open ticket per mark" rule its own comment promised — it only counted tickets — so a student could file the same complaint three times; an open or under-review ticket on the same mark is now a `409`.
- [x] **H-29** a resolved recheck never invalidated the locked snapshot — `d117264`. `POST /api/faculty/recheck` deleted the offering's `course_results` rows by reading `ticket.marks?.[0]?.assessments?.course_offerings?.[0]?.id`, but `marks!inner` is a to-one embed and returns an object, so that expression was always `undefined` and the delete never ran. A corrected score therefore left the transcript showing the old one forever. It now deletes by the offering id already resolved for the access check, and nulls `semester_results.sgpa` / `is_complete` for the affected students, because a locked SGPA that no longer matches its marks is the same disagreement one level up.
- [x] **H-30** a partially published term was written as a final SGPA — `d117264`. `snapshotResults` in `/api/faculty/publish` set `semester_results.is_complete` from `sgpa !== null`, and `sgpa` is non-null as soon as *one* course in the term is complete — so publishing the first of four subjects stamped the term final, contradicting the C-05 policy and the column's own comment (migration 022: "False while the term is still being assessed; SGPA is null until it is true"). The snapshot now reads the student's enrolments for that semester and marks the term final only when every enrolled offering has a locked, complete result; otherwise `sgpa` is null. `isTermFinal()` in `results.ts` holds the rule and `tests/term-finality.test.ts` pins it. The per-course rows also carry their real `offering_id` now instead of the current offering's id.
- [x] **H-31** one exempt assessment stopped a grouped course from ever completing — `5fbf166`. The flat path drops exempt work before scoring ("EXEMPT work is not graded and must not count against the student"), but `computeGroupedResult` built its group lists from every mark, so a group holding one exempt assessment could never satisfy `graded.length === marks.length`. The course kept a grade (`O`) and a percentage, reported `isComplete: false`, and carried `gradePoints: null` for good — `computeSemesterResults` only counts complete courses, so the course was missing from the SGPA forever and the dashboard progress bar read "2 of 3 graded" with nothing left to grade. `computeGroupedResult` now skips exempt marks when it builds the groups (a group whose marks are all exempt simply carries nothing, and a fully exempt course still falls through to the flat path), and the grouped branch reports `totalAssessments` without them so the two counts agree. `tests/exempt-and-threshold.test.ts` pins the completion, the grade points, the semester SGPA and the best-of case.
- [x] **H-32** the attendance summary compared each course against the previous course's threshold — `5fbf166`. `summariseAttendance` wrote every row's `thresholdPct` back into one shared `threshold` variable and then compared the next row against `row.thresholdPct ?? threshold`, so a course with no threshold of its own inherited whatever the row before it set: a 76% course was counted "below threshold" after an 80% course even though the default is 75. The returned `threshold` was whichever row came last, so the summary could name 80% for a student whose courses are all at the default. Each row is now measured against its own threshold (falling back to `DEFAULT_ATTENDANCE_THRESHOLD`), and the summary names a threshold only when every course agrees on one, otherwise the default. Pinned in `tests/exempt-and-threshold.test.ts`.
- [x] **H-33** every drained email lost its recipient's name, and the drain reported `remaining: 0` — `5fbf166`. `GET /api/cron/drain-email` called `sendTransactionalEmail` with `toName`, which is not a field of `TransactionalEmail` (`recipientName` is), and silenced the mismatch with `as never` — so Brevo was sent `name: undefined` and fell back to putting the address where the name goes on every marks-published and recheck email the queue delivered. The call now passes `recipientName` and the cast is gone, so the compiler checks the shape from here on. The same response built `remaining` as `batch - sent - failed`, which is zero by construction because every row in the batch is counted one way or the other; it now counts the rows still `pending` in `email_queue`.

## Rules for the loop

1. One item per run, two at most. Small commits.
2. Never push with a failing check.
3. Never widen a change beyond the finding.
4. If an item needs a policy decision, mark it `BLOCKED: needs Chandra` and move on.
5. Append the commit hash next to each completed item.
