// Service Worker ringan untuk Zynta.Ai (agar bisa diinstall jadi App tanpa mengunci cache lama)
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  // Selalu ambil versi terbaru langsung dari server agar update & API tetap real-time
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request));
});
