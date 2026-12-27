/* Krikbuzz Live Service Worker — Phase 11C Offline Scorecard PWA
 *
 * Security & privacy guarantees:
 * - Only intercepts same-origin GET requests.
 * - NEVER caches POST/PUT/PATCH/DELETE, WebSockets, auth, admin, chat, ask,
 *   predictions, participation, simulate, or any external origin.
 * - Only caches the public app shell, static hashed assets, and public
 *   GET /api/matches/:id/scoreboard + /scorecard snapshots.
 */

const CACHE_VERSION = 'v5';
const SHELL_CACHE = `krikbuzz-shell-${CACHE_VERSION}`;
const ASSET_CACHE = `krikbuzz-assets-${CACHE_VERSION}`;
const SCORECARD_CACHE = `krikbuzz-scorecard-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([SHELL_CACHE, ASSET_CACHE, SCORECARD_CACHE]);

const SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/favicon.ico',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

function isPublicScorecardPath(pathname) {
  return /^\/api\/matches\/[^/]+\/(scoreboard|scorecard)$/.test(pathname);
}

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/favicon.svg' ||
    pathname === '/favicon.ico' ||
    pathname === '/manifest.webmanifest'
  );
}

function shouldNeverCache(pathname) {
  return (
    pathname === '/api/time' ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/admin') ||
    pathname.startsWith('/ws') ||
    /^\/api\/matches\/[^/]+\/(chat|ask|predictions|participation|simulate|push)/.test(pathname)
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !ACTIVE_CACHES.has(k)).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (shouldNeverCache(url.pathname)) return;

  // Navigation requests (HTML app shell): network-first, fallback to cached '/'.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/');
          return (
            cached ||
            new Response('Offline — please reconnect to load Krikbuzz Live.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }),
    );
    return;
  }

  // Hashed Vite assets & icons: cache-first, populate on miss.
  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  // Approved public scoreboard/scorecard GET APIs: network-first (bypass HTTP cache) with offline cache fallback.
  if (isPublicScorecardPath(url.pathname)) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SCORECARD_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) {
            const headers = new Headers(cached.headers);
            headers.set('X-Krikbuzz-Offline', '1');
            const body = await cached.arrayBuffer();
            return new Response(body, {
              status: cached.status,
              statusText: cached.statusText,
              headers,
            });
          }
          return new Response(JSON.stringify({ error: 'Offline and no cached scorecard available.' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }),
    );
  }
});

// Phase 11F — Wicket Web Push Notification handlers (safe against malformed payloads).
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  if (!payload || typeof payload.title !== 'string' || typeof payload.body !== 'string') {
    return;
  }
  const options = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: typeof payload.tag === 'string' ? payload.tag : 'krikbuzz-wicket',
    renotify: false,
    data: {
      url: typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/',
    },
  };
  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client && client.url.includes(targetUrl)) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
