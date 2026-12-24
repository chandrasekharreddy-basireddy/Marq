/**
 * Reading more rows than PostgREST will return in one response.
 *
 * PostgREST caps every response at `db-max-rows` (1000 on Supabase) and does it
 * silently: the request succeeds, `error` is null, and the extra rows simply are
 * not there. A marks query is assessments × students, so a 120-student course
 * with ten assessments asks for 1200 rows and receives 1000 — the missing 200
 * cells read as "no mark", which makes a student look unassessed and a course
 * look incomplete. The same cap hit the publish snapshot: `course_results` for
 * a 400-student cohort is 2400 rows, so a term could never be called final.
 *
 * `fetchAllRows` walks the result in windows with `.range()`, which is the only
 * supported way to read past the cap. The caller must order by a unique key so
 * that consecutive windows cannot overlap or skip a row.
 */

/** PostgREST's default cap. Asking for more in one window returns less. */
export const POSTGREST_PAGE_SIZE = 1000;

/**
 * A hard stop, so a server that ignores `Range` (or a query that keeps growing
 * while we page it) cannot spin forever inside one request.
 */
export const MAX_PAGES = 50;

export interface PageResponse<T> {
  data: T[] | null;
  error: { message?: string } | null;
}

export interface FetchAllOptions {
  pageSize?: number;
  maxPages?: number;
}

/**
 * Reads every row of a query, one window at a time.
 *
 * `fetchPage(from, to)` must apply `.range(from, to)` to the same query each
 * time. A short page means the end; a full page means there may be more.
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResponse<T>>,
  options: FetchAllOptions = {}
): Promise<T[]> {
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? POSTGREST_PAGE_SIZE));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? MAX_PAGES));

  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message || "Could not read rows.");
    const batch = data ?? [];
    rows.push(...batch);
    // Fewer rows than the window asked for: that was the last page.
    if (batch.length < pageSize) return rows;
  }
  throw new Error("Result set exceeded maximum page limit.");
}
