// Service worker: caches the static app shell only. API responses (financial data, images, reports)
// are NEVER cached, so nothing from a previous user is available after logout.
const VERSION = 'patchi-v2.1.0';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/manifest.webmanifest', '/favicon.png?v=2',
  '/js/theme.js', '/js/app.js', '/js/ui.js', '/js/api.js', '/js/icons.js', '/js/shared.js', '/js/media.js', '/js/charts.js',
  '/img/logo.jpg', '/icons/icon-96.png?v=2', '/icons/icon-192.png', '/icons/icon-512.png',
  '/fonts/plex-sans-arabic-arabic-400-normal.woff2', '/fonts/plex-sans-arabic-arabic-500-normal.woff2', '/fonts/plex-sans-arabic-arabic-600-normal.woff2', '/fonts/plex-sans-arabic-arabic-700-normal.woff2',
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL))); });
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network-first so updates arrive immediately; cached shell is only an offline fallback.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});
