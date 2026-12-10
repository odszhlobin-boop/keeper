/* KEEPER — сервис-воркер: приложение остаётся работоспособным без сервера.
 *
 * Что кэшируется:
 *   · оболочка (index.html, собранные ассеты, шрифты) — можно открыть приложение;
 *   · ответы API (реестр, карточки, справочники) — видны последние полученные данные;
 *   · файлы документов — ранее открытый PDF открывается офлайн.
 *
 * Стратегии: оболочка и API — network-first (свежие данные, при обрыве — из кэша),
 * ассеты с хэшем в имени — cache-first (они неизменяемы).
 */

const SHELL_CACHE = 'keeper-shell-v2';
const DATA_CACHE = 'keeper-data-v2';
const BASE = new URL(self.registration.scope).pathname;

const SHELL = [
  BASE,
  `${BASE}index.html`,
  `${BASE}manifest.webmanifest`,
  `${BASE}icons/icon-192.png`,
  `${BASE}icons/icon-512.png`,
  `${BASE}icons/apple-touch-icon.png`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== DATA_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

function isAsset(pathname) {
  return pathname.includes('/assets/') || /\.(css|js|mjs|wasm|woff2|svg|png|ico)$/.test(pathname);
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // проверка живости сервера всегда идёт в сеть, иначе офлайн не определить
  if (url.pathname === `${BASE}healthz` || url.pathname === `${BASE}readyz`) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, SHELL_CACHE));
    return;
  }

  if (url.pathname.startsWith(`${BASE}api/`)) {
    // файлы неизменяемы и крупны: кэш даёт их офлайн без повторной загрузки
    event.respondWith(networkFirst(request, DATA_CACHE));
    return;
  }

  if (isAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }

  event.respondWith(networkFirst(request, SHELL_CACHE));
});
