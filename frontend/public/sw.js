const CACHE = 'tuvi-v10';
const SHELL = [
  '/app/',
  '/app/index.html',
  '/app/almanac.css',
  '/app/icon.svg',
  '/app/manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // API calls and external CDN: network only (no caching)
  if (url.pathname.startsWith('/api/') || url.origin !== location.origin) return;
  if (e.request.method !== 'GET') return;

  // HTML/navigation must be network-first so a newly deployed UI is visible
  // immediately. Fall back to cache only when offline.
  if (e.request.mode === 'navigate' || url.pathname === '/app/' || url.pathname.endsWith('/index.html')) {
    e.respondWith(
      fetch(e.request).then(response => {
        if (response.ok) caches.open(CACHE).then(c => c.put(e.request, response.clone())).catch(() => {});
        return response;
      }).catch(() => caches.match(e.request))
    );
    return;
  }

  // Static assets: cache-first
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(response => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone)).catch(() => {});
        }
        return response;
      });
    })
  );
});
