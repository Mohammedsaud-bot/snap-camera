// Offline cache. Network first so updates arrive at once; cache when offline.
const C = 'cam-v20';
const F = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png',
  './css/tokens.css', './css/components.css', './css/app.css',
  './js/remux.js', './js/engine.js', './js/main.js', './js/state.js', './js/ui.js', './js/camera.js',
  './js/capture.js', './js/record.js', './js/review.js', './js/controls.js', './js/settings.js'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(F))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)).catch(() => { }); return r; }).catch(() => caches.match(e.request)));
});
