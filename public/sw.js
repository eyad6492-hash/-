// Service worker: caches the app shell only. API responses (client data) are never cached.
// The build (scripts/embed-assets.mjs) fills VERSION and ASSETS automatically from the file contents:
// ASSETS maps every app file to a content hash, so an update downloads only the files that changed.
const VERSION = 'mbcc-dev';
const ASSETS = {}; /*__ASSETS__*/
const keyOf = (path) => `${path}?v=${ASSETS[path]}`;
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(Object.keys(ASSETS).map(async (path) => {
      const key = keyOf(path);
      if (await cache.match(key)) return;
      const old = await caches.match(key);  // unchanged file from the previous version: reuse, no download
      if (old) return cache.put(key, old);
      const res = await fetch(path, { cache: 'no-cache' });
      if (res.ok) await cache.put(key, res);
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Media Buyer Control Center', {
    body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-96.png', dir: 'rtl', lang: 'ar', tag: d.tag || 'mbcc-daily', renotify: true, data: { url: d.url || '/#/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/#/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.location.origin)) { c.navigate(target).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    // Pages: network first (picks up a new version immediately), cached app shell when offline.
    e.respondWith(fetch(e.request).catch(() => caches.match(keyOf('/index.html')).then((r) => r || caches.match('/'))));
    return;
  }
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  if (!ASSETS[path] || url.search) return;  // not an app file (e.g. shared PDF links): plain network
  // App files are versioned by content hash: serve from cache instantly, fetch once if missing.
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const hit = await cache.match(keyOf(path));
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok) cache.put(keyOf(path), res.clone());
    return res;
  }));
});
