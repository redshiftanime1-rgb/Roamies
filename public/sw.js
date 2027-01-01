/* Roamies Service Worker — offline support for Android & Windows PWA */
var CACHE_NAME = 'roamies-v1';
var PRECACHE = [
  '/',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/showcase/desktop.html?host=web&only=sidekick',
  '/showcase/panel/index.html',
  '/showcase/panel/panel.css',
  '/showcase/panel/panel.js',
  '/showcase/panel/whatsnew.json',
  '/showcase/onboarding/index.html',
  '/showcase/onboarding/onboarding.css',
  '/showcase/onboarding/onboarding.js',
  '/showcase/onboarding/fonts/doto.woff2',
  '/showcase/onboarding/fonts/martian-mono.woff2'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(
        PRECACHE.map(function (url) {
          return cache.add(url).catch(function () {});
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== CACHE_NAME) return caches.delete(k);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Network-first for API endpoints
  if (url.pathname.indexOf('/api/') === 0) {
    event.respondWith(
      fetch(req).catch(function () {
        return caches.match(req);
      })
    );
    return;
  }

  // Stale-while-revalidate for app shell & showcase assets (works offline on Android & Windows)
  event.respondWith(
    caches.match(req).then(function (cached) {
      var fetched = fetch(req).then(function (res) {
        if (res && res.status === 200 && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, copy).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return cached;
      });
      return cached || fetched;
    })
  );
});
