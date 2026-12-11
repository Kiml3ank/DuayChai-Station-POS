/* DuayChai Station POS: offline support.
   Keeps the app files (and the Lao font) on the iPad so the POS opens without internet.
   Bump VERSION whenever you change a file, so iPads pick up the new version. */
const VERSION = 'dcs-v52';
const FILES = [
  './', 'index.html', 'css/app.css', 'js/data.js', 'js/art.js', 'js/xlsx.js', 'js/app.js', 'js/vendor/jsQR.js', 'manifest.webmanifest',
  'assets/logo.png', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const font = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !font) return;
  if (url.pathname.includes('/api/')) return;            // server API: never cached

  // Network first (so updates show up straight away); the cached copy when offline
  // or when the shop Wi-Fi takes longer than 3 seconds.
  const cached = () => caches.match(req, { ignoreSearch: true })
    .then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined));
  // An error answer (e.g. 502 while the server restarts) counts as "no network": use the saved copy instead,
  // so a deploy can't leave the logo or a script missing on the iPad.
  const net = fetch(req).then(res => {
    if (!(res.ok || res.type === 'opaque')) return cached().then(hit => hit || res);
    const copy = res.clone();
    caches.open(VERSION).then(c => c.put(req, copy));
    return res;
  });
  const slow = new Promise(r => setTimeout(r, 3000)).then(cached);
  e.respondWith(
    Promise.race([net.catch(cached), slow.then(hit => hit || net)])
      .then(res => res || net)
      .catch(() => cached().then(hit => hit || Response.error()))
  );
});
