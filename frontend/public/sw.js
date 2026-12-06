// PB&J's service worker: it only shows pop-up notifications (push messages) and opens the right page when one is tapped.
// It caches nothing and never touches pages, so it can't break the site.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(String(d.title || "PB&J").slice(0, 80), {
    body: String(d.body || "").slice(0, 300), tag: d.tag || undefined, icon: "/mascot/bread.webp", badge: "/mascot/bread.webp",
    data: { url: typeof d.url === "string" && d.url.startsWith("/") ? d.url : "/spontys.html#/notifications" }, // only pages on this site
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/spontys.html#/notifications", self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
    const open = list.find((c) => new URL(c.url).pathname === "/spontys.html");
    if (open && url.includes("/spontys.html")) { await open.focus(); return open.navigate(url); } // already open: go to the page there
    return self.clients.openWindow(url);
  }));
});
