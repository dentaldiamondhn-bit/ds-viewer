// DS Viewer app-shell worker. It never touches authenticated data, remote
// origins or non-GET requests: the viewer owns its own image and metadata caches.
const CACHE_NAME = 'ds-viewer-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(['/', '/sign-in', '/manifest.json', '/icon.svg']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('ds-viewer-shell-') && name !== CACHE_NAME)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// The installed UI posts this after the user accepts an update.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isStaticAsset(pathname) {
  return (
    pathname.startsWith('/_next/static/') ||
    pathname === '/manifest.json' ||
    pathname === '/icon.svg' ||
    /\.(?:css|js|mjs|map|svg|png|jpe?g|webp|ico|woff2?|ttf)$/i.test(pathname)
  );
}

function isShellPage(pathname) {
  return pathname === '/' || pathname === '/sign-in';
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    await cache.put(request, response.clone());
  }
  return response;
}

async function navigationFallback() {
  return (await caches.match('/')) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  const isNavigation = request.mode === 'navigate';
  if (!isNavigation && !isStaticAsset(url.pathname)) return;

  if (isNavigation && !isShellPage(url.pathname)) {
    // Signed-in pages stay live; only the public shell is available offline.
    event.respondWith(fetch(request).catch(navigationFallback));
    return;
  }

  event.respondWith(
    cacheFirst(request).catch(() => (isNavigation ? navigationFallback() : Response.error())),
  );
});
