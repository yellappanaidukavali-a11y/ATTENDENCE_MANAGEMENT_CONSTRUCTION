/* WorkerPayroll — service worker (offline app shell for laptop/mobile install).
 * API calls are always live (never cached). Bump CACHE when app files change. */
const CACHE = 'workerpayroll-v6';
const ASSETS = [
  '/',
  '/index.html',
  '/workers.html',
  '/attendance.html',
  '/salary.html',
  '/payments.html',
  '/history.html',
  '/reports.html',
  '/about.html',
  '/css/style.css',
  '/js/i18n.js',
  '/js/app.js',
  '/js/pages/dashboard.js',
  '/js/pages/workers.js',
  '/js/pages/attendance.js',
  '/js/pages/salary.js',
  '/js/pages/payments.js',
  '/js/pages/history.js',
  '/js/pages/reports.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // always network — live data

  // Pages: network first, cache as fallback (skip caching redirects / login page)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && !res.redirected && url.pathname !== '/login.html') {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/index.html')))
    );
    return;
  }

  // Static assets: cache first, then network
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && !res.redirected) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});

// Clicking the daily reminder notification focuses the app (or opens it)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('/');
    })
  );
});
