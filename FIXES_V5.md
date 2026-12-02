# Marq v5 — what changed in this build

Four production blockers from the independent review (`marq-review.md`) are fixed here.
Nothing else in the application logic was touched.

---

## 1. The PWA manifest is now a real manifest

**Before:** `public/manifest.webmanifest` was a 0-byte file, referenced by `src/app/layout.tsx:28` and precached by `public/sw.js:4`. Chrome rejects it, so the app could not be installed.

**Now:** a complete manifest — `name`, `short_name`, `id`, `start_url`, `scope`, `display: standalone`, `theme_color: #0A1930`, `background_color: #F5F7FA`, all three existing icons (192, 512, and the maskable 512), plus a "My Marks" shortcut.

Verified: served at `/manifest.webmanifest` as `application/manifest+json`, 1171 bytes, 3 icons, `start_url: /`.

---

## 2. Uploads write in batches, and failures are reported

**Before** (`src/app/api/faculty/upload/route.ts`): one `await` per assessment lookup, one per assessment insert, and one `marks.upsert` **per cell**. A 60-student sheet with 5 assessments cost ~312 sequential requests. `upErr` was discarded, so the route reported success even when writes failed.

**Now:**

- Assessments are fetched with a single `.in("title", titles)` query and created with one batch insert. The TA / published-assessment guard is unchanged.
- Mark cells are collected into a `Map` keyed by `assessment_id:student_id` (which also de-duplicates a sheet that lists the same student twice — Postgres rejects an upsert that touches the same row twice), then written in chunks of 500.
- `export const maxDuration = 60` is set on the route.
- If any batch fails, the response is **502** with `ok: false, partial: true`, the number of cells saved, and the database's own message — instead of a false success.
- The success payload gained `attemptedCells` so the client can compare saved against attempted.

Measured against the real route handler (fake PostgREST behind it, real HTTP request):

| Case | Raw cells | Requests before | Requests now |
|---|---|---|---|
| 60 students × 5 assessments | 300 | ~312 | **11** (1 mark upsert of 300 rows) |
| 60 students × 10 assessments, every student listed twice | 1,200 | ~1,215 | **12** (upserts of 500 + 100 after de-dupe) |
| Same, with the marks write forced to fail | 300 | reported success | **502**, `partial: true`, "Saved 0 of 300 mark cells" |

---

## 3. SheetJS is on a patched build

**Before:** `xlsx@0.18.5` — CVE-2023-30533 (prototype pollution, fixed in 0.19.3) and CVE-2024-22363 (ReDoS, fixed in 0.20.2). npm's `xlsx` package is frozen at 0.18.5 and will not be updated.

**Now:** `@e965/xlsx@0.20.3`, the published mirror of SheetJS Community Edition 0.20.3, imported by the three files that use it:

- `src/lib/parser/sheetParser.ts`
- `src/lib/parser/attendanceParser.ts`
- `src/app/api/admin/roster-promote/route.ts`

All 15 tests pass against the new build, including the six bundled sample workbooks.

> **Recommended follow-up.** `@e965/xlsx` is a community republish, not SheetJS's own distribution channel. When you have unrestricted network access, switch to the canonical tarball:
>
> ```bash
> npm uninstall @e965/xlsx
> npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
> ```
>
> then change the three imports back to `"xlsx"`. Same version, same API, official provenance. I could not fetch that tarball from this environment (the CDN is blocked), which is the only reason the mirror is in place.

---

## 4. Next.js is off the end-of-life 14.2 line

**Before:** `next@14.2.35` + React 18.3. `npm audit` reported 25 advisories against it, 3 critical.

**Now:** `next@15.5.29` (the security-maintained 15.5 backport line) + `react@19.3.1` / `react-dom@19.3.1`, with `@types/react@19`.

Three code changes were needed for the App Router async APIs:

- `src/lib/auth/session.ts` — `cookies()` is now awaited in `getSessionUser()` and `revokeCurrentSession()`.
- `src/app/verify/page.tsx` — `searchParams` is now a Promise; the page is `async` and awaits it.

Verified: `tsc --noEmit` clean, 15/15 tests, `next build` clean (23 pages), app boots and serves, and `/verify` renders **"Authentic Marq Ledger"** for a freshly signed token and **"Verification Failed"** for a tampered one — which also proves the `searchParams` fix works, since a broken one would show the failure page for every token.

Remaining `npm audit` output: **0 critical, 0 high in runtime code.** What is left is `postcss` (build-time only, and only pulled in transitively by Next) and `zod@3` (advisory is memory exhaustion on oversized constrained collections; the schemas here are short strings). Neither is on a request path a student or faculty member can reach.

---

## Still open (not touched in this build)

These were in the review but are outside the four blockers:

- `weightedAvgPct` and the hardcoded `semester: "Fall 2026"` in `src/app/api/transcript/sign/route.ts`.
- A sheet carrying both "Roll No" and "Reg No" still creates a phantom "Reg No" assessment.
- A column with no `(max)` marker still defaults to 100 marks.
- The service worker never caches `/`, so offline launch shows the fallback text.
- No duplicate guard on recheck tickets; push endpoint takeover via `onConflict: "endpoint"`.
