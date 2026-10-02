// Service worker: keeps the app installable AND makes repeat opens fast by
// caching static build assets. Only content-hashed, immutable files are
// cached (Next's /_next/static/* and the icons), so a new deploy can never
// serve stale code — new deploys produce new filenames. Pages, API calls,
// Supabase requests and server actions are never touched (always network),
// so payroll/attendance data is never served from a cache.
const CACHE = "ag-hr-static-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function isCacheable(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") ||
      url.pathname === "/icon-192.png" ||
      url.pathname === "/icon-512.png")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!isCacheable(url)) return; // everything else goes straight to the network

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    }),
  );
});
