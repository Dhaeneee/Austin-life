// Austin HQ – enkel voor pushmeldingen (geen offline-cache, zodat je altijd de nieuwste versie krijgt)
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { /* lege melding */ }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || "Austin HQ", { body: d.body || "", icon: "icon-192.png", badge: "badge-96.png", tag: d.tag || undefined, data: { url: d.url || "#vandaag" } });
    (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).forEach((c) => c.postMessage({ type: "hq-ververs" }));
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close(); const u = new URL(e.notification.data?.url || "#vandaag", self.registration.scope);
  e.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) if (c.url.startsWith(self.registration.scope)) { await c.focus(); c.postMessage({ type: "hq-ga", hash: u.hash }); return; }
    await self.clients.openWindow(u.origin === self.location.origin ? u.href : self.registration.scope);
  })());
});
