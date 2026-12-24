import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * The service worker, served with a cache name that changes on every deploy.
 *
 * The old copy lived in /public with a hard-coded cache name, so a browser that
 * had installed it kept serving the previous build's assets and never noticed a
 * new release. Serving it from a route means the bytes change whenever the build
 * does, the browser installs the new worker, and the activate step wipes the old
 * cache.
 */
function buildId(): string {
  return (
    process.env.NEXT_PUBLIC_BUILD_STAMP ||
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ||
    "dev"
  );
}

export async function GET() {
  const version = buildId();

  const source = `// Marq service worker — build ${version.replace(/[^A-Za-z0-9._-]/g, "_")}
const VERSION = ${JSON.stringify(version)};
const STATIC_CACHE = "marq-static-" + VERSION;
const PRECACHE = ["/manifest.webmanifest", "/saiu-emblem.png", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("push", (event) => {
  let payload = { title: "Marq — Sai University", body: "New assessment update available.", url: "/" };
  try {
    if (event.data) payload = Object.assign(payload, event.data.json());
  } catch (e) {}
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: payload.url || "/" },
      tag: "marq-update",
      renotify: true
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let safeUrl = "/";
  try {
    const parsed = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : "/", self.location.origin);
    if (parsed.origin === self.location.origin) safeUrl = parsed.href;
  } catch (e) {}
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url === safeUrl && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(safeUrl);
    })
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Authenticated data and transcript verification pages are never cached.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/verify")) return;

  // Navigations: network first, so a new deploy is picked up on the next load.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Only cache the root portal shell; never store query-bearing pages.
          if (res.ok && url.pathname === "/") {
            const clone = res.clone();
            caches.open(STATIC_CACHE).then((c) => c.put("/shell", clone)).catch(() => undefined);
          }
          return res;
        })
        .catch(async () => {
          const shell = await caches.match("/shell");
          if (shell) return shell;
          return new Response(
          "<!doctype html><meta charset=utf-8><title>Marq offline</title><body style=\\"font-family:system-ui;padding:40px;max-width:36rem;margin:auto\\"><h1 style=\\"font-size:20px\\">You are offline</h1><p style=\\"color:#666\\">Reconnect and reload to see your published marks.</p></body>",
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
        })
    );
    return;
  }

  // Build assets and icons: serve from cache, refresh in the background.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || /\\.(png|ico|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(STATIC_CACHE).then((c) => c.put(req, clone)).catch(() => undefined);
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
`;

  return new NextResponse(source, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}
