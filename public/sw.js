const CACHE = 'rw-pwa-v18';
const SHELL = [
  '/',
  '/index.html',
  '/privacy.html',
  '/styles.css',
  '/app.js',
  '/webm-muxer.js',
  '/mp4-muxer.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/btn_strava_connect_with_orange_x2.png',
  '/icons/api_logo_pwrdBy_strava_horiz_orange.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || e.request.method !== 'GET') return;
  // Network-first so updates apply immediately on refresh, with offline cache fallback
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
