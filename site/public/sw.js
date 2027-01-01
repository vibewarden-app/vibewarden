// La pagina di controllo si apre anche senza rete. Prima si chiede sempre la versione nuova: la copia serve solo offline.
const CACHE = 'vibewarden-1';
const PAGES = ['/scan', '/it/controlla', '/styles.css', '/favicon.png', '/check/page.js', '/check/worker.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // force-cache: riusa ciò che il browser ha appena scaricato.
      .then((cache) => Promise.all(PAGES.map((page) => fetch(page, { cache: 'force-cache' }).then((r) => (r.ok && !r.redirected ? cache.put(page, r) : undefined)).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !PAGES.includes(url.pathname)) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok && !response.redirected) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(url.pathname)) ?? Response.error()),
  );
});
