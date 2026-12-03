# Marq v12 — remaining audit findings

Everything still open from the Gemini audit on b617f1c, except one item noted at
the end.

## P0 / P1 still open after v11

- **P0-9 offline launch.** The worker now caches the rendered shell on the first
  successful navigation (`/shell`) and serves it when the network is gone, so a
  cold offline launch renders the app instead of a 503 page.
- **P1-1 cross-school hod.** `resolveOfferingAccess` no longer grants a HOD
  blanket access: it compares the offering's `courses.school_code` with the
  viewer's school. `MarqApp` maps `hod` / `exam_cell` to their own workspace
  labels and routes both to the admin portal, which previously rendered nothing.
- **P1-9 UI regressions.** Notification bell visible below 1024px, duplicate
  React key in the publish list fixed, TA recheck buttons disabled with a title.

## Medium / Low

- **Offering staff enumeration** — `GET /api/admin/offerings/[id]/faculty` now
  requires `resolveOfferingAccess`, checks both query errors, and uses the
  correct FK (`offering_tas_ta_user_id_fkey`) for the TA join.
- **CSV formula injection** — `sanitiseCell()` prefixes `= + - @ tab CR` values
  in the consolidated export and the marksheet template.
- **Error leakage** — raw Postgres messages removed from six routes; the roster
  importer now reports "could not be saved" per row.
- **Deactivated accounts** — `verify-otp` selects `is_active` and refuses a
  deactivated account before minting a session.
- **Tooling** — `engines.node >= 22` pinned (supabase-js requires it).

## Deliberately not changed

**CSP `script-src 'unsafe-inline'`.** Next.js injects inline bootstrap and
hydration scripts; removing `unsafe-inline` without a nonce pipeline breaks
every page. The correct fix is a nonce generated per request in `middleware.ts`
and threaded through `next.config` — a change that needs its own test pass on a
preview deployment. Flagged rather than half-done.

## Not yet done

- P1-3 Brevo quota split / batched sends.
- P2 provisional SGPA, mixed weights, parser edge cases, PDF token fields,
  class-stats opt-in column, AcademicsManager overflow, duplicate summary fetch.
- Test coverage beyond the 23 existing cases.
