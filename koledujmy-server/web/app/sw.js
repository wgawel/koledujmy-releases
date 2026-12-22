/* Kolędujmy – service worker wersji internetowej: praca bez internetu i aktualizacje. */
const VERSION = '1.0.49-test-274400b';
const CACHE = 'koledujmy-app-' + VERSION;
const FILES = ['./', 'style.css', 'qrcode.js', 'core.js', 'songs.js', 'app.js', 'tuner.js', 'print.js', 'abcjs.min.js',
  'manifest.webmanifest', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // usuwamy tylko stare wersje aplikacji (nuty w „koledujmy-nuty” zostają)
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('koledujmy-app-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(new URL('./', location.href).pathname)) return;
  if (req.mode === 'navigate') {
    // strona: najpierw sieć (krótko), potem zapisana wersja
    e.respondWith((async () => {
      const cached = await caches.match('./');
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), cached ? 3000 : 15000);
        const r = await fetch(req, { signal: ctrl.signal });
        clearTimeout(t);
        return r.ok || !cached ? r : cached;
      } catch (err) { return cached || Response.error(); }
    })());
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});
