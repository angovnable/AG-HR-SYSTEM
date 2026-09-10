// Minimal service worker: exists mainly so the app is installable as a
// PWA (browsers require an active service worker for the install
// prompt). It deliberately does NOT implement an offline-first asset
// cache — that's a bigger commitment (cache invalidation on every
// deploy) than Phase 2 needs. The actual FR-ATT-08 offline tolerance is
// handled in application code (see src/lib/attendance/offline-queue.ts),
// not here, because Background Sync — the API this file would otherwise
// use — isn't supported in iOS Safari, a target platform for this app.
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  // No-op: pass every request straight through to the network. Present
  // only so the browser recognizes this as a valid, controlling service
  // worker for installability.
});
