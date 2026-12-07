// PBJ no longer uses a service worker. This one only cleans up after the old pop-up version:
// it drops any pop-up subscription, then removes itself. It caches nothing and registers nothing.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  try { const sub = await self.registration.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch { /* nothing to drop */ }
  await self.registration.unregister();
})()));
