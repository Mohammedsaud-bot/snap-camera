const C = 'snap-studio-v21';
const F = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './css/tokens.css', './css/components.css', './css/app.css', './css/studio.css', './js/remux.js', './js/engine.js', './js/main.js', './js/state.js', './js/ui.js', './js/camera.js', './js/capture.js', './js/record.js', './js/review.js', './js/controls.js', './js/settings.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(F)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C && (k.startsWith('cam-v') || k.startsWith('snap-studio-'))).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).catch(async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? await caches.match('./index.html') : Response.error())));
});
