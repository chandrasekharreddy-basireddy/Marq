/**
 * Assessment titles inside one course plan.
 *
 * A plan is saved by title: the route reads the offering's existing assessments
 * with `.in("title", titles)` and moves each match into its group. Two groups
 * that name the same assessment therefore write the same row twice — the second
 * group wins, the first is left holding nothing. Its weight never reaches the
 * course total, so the course can never be complete: it earns no grade points,
 * never enters the SGPA, and the student's dashboard shows a group with no work
 * left to grade.
 *
 * Comparing the way the database does (case-insensitively, whitespace folded)
 * means "Quiz 1" and "quiz  1" are caught as the same assessment too.
 */
export function duplicateAssessmentTitles(titles: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const raw of titles) {
    const display = raw.trim();
    const key = display.toLowerCase().replace(/\s+/g, " ");
    if (!key) continue;
    if (seen.has(key)) duplicates.add(display);
    else seen.add(key);
  }
  return [...duplicates];
}
