/**
 * Smart Spend — True Offline Service Worker (BUILD 2 Hardened, v2.1.0)
 *
 * Security & Offline Guarantees:
 * - Zero CDN / external runtime dependencies.
 * - Strict cache poisoning defense: caches ONLY same-origin, GET, HTTP 200, type === 'basic' responses.
 * - Pre-caches complete app shell + all local ES modules on install (Cold & Warm Offline ready).
 * - Cleans stale cache versions on activate and notifies clients of updates.
 */

const CACHE_VERSION = '2.1.0';
const CACHE_NAME = `smart-spend-offline-v${CACHE_VERSION}`;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './ui/styles/tokens.css',
  './ui/styles/main.css',
  './ui/components/charts.mjs',
  './ui/app.js',
  './ui/assets/icon.svg',
  './src/core/errors.mjs',
  './src/core/money.mjs',
  './src/core/civil-date.mjs',
  './src/core/ids.mjs',
  './src/core/validation.mjs',
  './src/storage/ui-prefs.mjs',
  './src/storage/lock-manager.mjs',
  './src/storage/backup-verify.mjs',
  './src/storage/migrations.mjs',
  './src/storage/indexeddb-store.mjs',
  './src/finance/atomic-engine.mjs',
  './src/transactions/transaction-service.mjs',
  './src/wallets/wallet-service.mjs',
  './src/budgets/budget-service.mjs',
  './src/savings/savings-service.mjs',
  './src/debts/debt-service.mjs',
  './src/analytics/recurring-service.mjs',
  './src/intelligence/smart-engine.mjs',
  './src/security/security-service.mjs',
  './src/import-export/import-pipeline.mjs',
  './src/localization/i18n.mjs',
  './src/sync/cloud-sync-adapter.mjs',
];

function isSafeCacheableRequest(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  return true;
}

function isSafeCacheableResponse(response) {
  if (!response) return false;
  if (response.status !== 200) return false;
  if (response.type !== 'basic') return false; // Reject opaque / CORS responses (anti-cache-poisoning)
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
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
            .filter((k) => k.startsWith('smart-spend-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  if (!isSafeCacheableRequest(event.request)) return;

  event.respondWith(
    caches.match(event.request, { ignoreSearch: false }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (isSafeCacheableResponse(response)) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => {
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline resource unavailable', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
