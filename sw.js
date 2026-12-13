// Cho app mở được khi không có mạng: lấy bản mới khi có mạng, dùng bản đã lưu khi mất mạng
const V = 'sotay-v11';
const ASSETS = ['./', 'index.html', 'app.css', 'manifest.webmanifest',
  'js/main.js', 'js/util.js', 'js/db.js', 'js/ink.js', 'js/shapes.js', 'js/paper.js', 'js/pouch.js', 'js/library.js', 'js/editor.js',
  'js/items.js', 'js/files.js', 'js/export.js', 'js/sync.js', 'js/config.js', 'js/textsel.js', 'js/ai.js',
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
  const u = new URL(e.request.url);
  if (u.origin !== location.origin && u.hostname !== 'cdnjs.cloudflare.com' && !u.hostname.endsWith('gstatic.com') && u.hostname !== 'fonts.googleapis.com') return;   // Drive, Google: không lưu đệm
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
