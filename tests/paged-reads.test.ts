import test from "node:test";
import assert from "node:assert/strict";

import { fetchAllRows, MAX_PAGES, POSTGREST_PAGE_SIZE } from "../src/lib/db/paged";

/**
 * H-40: PostgREST caps a response at 1000 rows and does not say so. Every
 * grading read that could exceed that (a course's marks are assessments ×
 * students; a cohort's locked results are students × courses) silently lost the
 * tail, and the missing cells read as "not graded" — a student with no mark and
 * a term that could never be called final.
 */

function fakeTable(total: number) {
  const all = Array.from({ length: total }, (_, i) => ({ id: i }));
  const windows: Array<[number, number]> = [];
  const fetchPage = (from: number, to: number) => {
    windows.push([from, to]);
    return Promise.resolve({ data: all.slice(from, to + 1), error: null });
  };
  return { all, windows, fetchPage };
}

test("H-40 a read larger than the cap returns every row, in windows", async () => {
  const table = fakeTable(2400);
  const rows = await fetchAllRows<{ id: number }>(table.fetchPage);

  assert.equal(rows.length, 2400);
  assert.equal(rows[0].id, 0);
  assert.equal(rows[2399].id, 2399);
  assert.deepEqual(table.windows, [
    [0, POSTGREST_PAGE_SIZE - 1],
    [1000, 1999],
    [2000, 2999],
  ]);
});

test("H-40 an exact multiple of the page size stops on the empty window", async () => {
  const table = fakeTable(2000);
  const rows = await fetchAllRows<{ id: number }>(table.fetchPage);

  assert.equal(rows.length, 2000);
  assert.equal(table.windows.length, 3);
});

test("H-40 a short first window costs one request", async () => {
  const table = fakeTable(12);
  const rows = await fetchAllRows<{ id: number }>(table.fetchPage);

  assert.equal(rows.length, 12);
  assert.equal(table.windows.length, 1);
});

test("H-40 a query error is raised, never read as an empty page", async () => {
  await assert.rejects(
    () =>
      fetchAllRows<{ id: number }>(() =>
        Promise.resolve({ data: null, error: { message: "Could not load marks." } })
      ),
    /Could not load marks/
  );
});

test("H-40 a server that ignores the window cannot spin forever", async () => {
  // Every request answers with a full page of the same 1000 rows.
  const page = Array.from({ length: 1000 }, (_, i) => ({ id: i }));
  let calls = 0;
  await assert.rejects(
    () =>
      fetchAllRows<{ id: number }>(() => {
        calls++;
        return Promise.resolve({ data: page, error: null });
      }),
    /maximum page limit/i
  );

  assert.equal(calls, MAX_PAGES);
});
