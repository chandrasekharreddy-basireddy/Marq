# Marq v10 — why a deploy never reached the phone

## The real cause

`public/sw.js` shipped a hard-coded cache name:

```js
const STATIC_CACHE = "marq-static-v2";
```

`activate` only deletes caches whose name differs from that constant, so the
cache survived every deploy, and `_next/static/*` was served **cache-first**. A
device that had installed the PWA kept running the JavaScript bundle it first
cached. New builds were deployed and never seen — which is why the portal looked
unchanged for weeks and why the student fix appeared to do nothing.

## Fixed

- `/sw.js` is now served by a route (`src/app/route/sw.js`), not a static file.
  The build stamp is baked into the worker source, so the bytes differ on every
  deploy and the browser installs the new worker.
- Cache name is `marq-static-<build>`, and `activate` deletes **every** other
  cache.
- `install` calls `skipWaiting()`, `activate` calls `clients.claim()`, and the
  page reloads once on `controllerchange`.
- Navigations are network-first; only build assets and icons are cached, with a
  background refresh.
- `PwaManager` registers with `updateViaCache: "none"` and calls `reg.update()`
  on every load.

## Diagnosing what is deployed

`GET /api/health` now returns:

```json
{ "status": "ok", "mode": "production", "build": "20261203-0931", "database": "ok" }
```

If `build` is missing or older than the last commit, the deployment is stale —
that is a Vercel problem, not an application one. The sidebar also prints
`v7 · <stamp>`.

## Student data

`vishal.b-29@scds.saiuniversity.edu.in` → roster row `250200300` (Belum Vishal
Reddy), linked and enrolled in CDS104. The ledger is empty until marks are
published for that offering.
