// Cho app má»Ÿ Ä‘Æ°á»£c khi khÃ´ng cÃ³ máº¡ng: láº¥y báº£n má»›i khi cÃ³ máº¡ng, dÃ¹ng báº£n Ä‘Ã£ lÆ°u khi máº¥t máº¡ng
const V = 'sotay-v5';
const ASSETS = ['./', 'index.html', 'app.css', 'manifest.webmanifest',
  'js/main.js', 'js/util.js', 'js/db.js', 'js/ink.js', 'js/shapes.js', 'js/paper.js', 'js/pouch.js', 'js/library.js', 'js/editor.js',
  'js/items.js', 'js/files.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
