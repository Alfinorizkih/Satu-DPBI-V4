const STATIC_CACHE = 'satu-dpbi-static-v470';
const PUBLIC_CACHE = 'satu-dpbi-public-v470';

const APP_SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

function isSensitiveOrNoCachePath(pathname) {
  if (!pathname.startsWith('/api/')) return false;
  if (pathname.startsWith('/api/auth/')) return true;
  if (pathname.startsWith('/api/public/verify')) return true;
  if (pathname.startsWith('/api/files/')) return true;
  if (pathname.startsWith('/api/system/backup')) return true;
  if (pathname.startsWith('/api/audit-logs')) return true;
  if (pathname.startsWith('/api/governance/')) return true;
  if (pathname.startsWith('/api/v47/writing-assistant')) return true;
  if (pathname.includes('otp') || pathname.includes('token') || pathname.includes('password')) return true;
  return true; // Never cache authenticated /api/* JSON payloads in Service Worker
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== PUBLIC_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_USER_CACHE') {
    event.waitUntil(
      caches.delete(PUBLIC_CACHE).catch(() => {})
    );
  }
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Strictly bypass Service Worker cache for all API endpoints, auth, verification, and private uploads
  if (isSensitiveOrNoCachePath(url.pathname)) {
    return;
  }

  // Never cache verify results routes to preserve anti-cache revocation guarantees
  if (url.pathname.startsWith('/verify/')) {
    return;
  }

  // Static immutable build/public assets: stale-while-revalidate
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.webp') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const networkFetch = fetch(req)
            .then((res) => {
              if (res && res.ok && res.type === 'basic') {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  // HTML Navigation: Network-First with offline app-shell fallback
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && !url.pathname.startsWith('/verify')) {
            const copy = res.clone();
            caches.open(PUBLIC_CACHE).then((cache) => cache.put('/', copy).catch(() => {}));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((cached) => cached || caches.match('/') || new Response('Offline', { status: 503 }))
        )
    );
  }
});
