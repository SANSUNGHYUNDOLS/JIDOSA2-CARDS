/* 오프라인용 서비스 워커: 배포본 파일을 모두 미리 담고, 새 판은 사용자가 '새로 고침'을 눌러야 바꾼다. */
const VER = "v202612141613", FILES = ["./","./app.css","./app.js","./icon-192.png","./icon-512.png","./icon-maskable-512.png","./index.html","./manifest.webmanifest"], CACHE = 'jd-' + VER;
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('jd-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(caches.open(CACHE).then(c => c.match('./index.html')).then(m => m || fetch(r)));
    return;
  }
  e.respondWith(caches.open(CACHE).then(c => c.match(r, {ignoreSearch: true})).then(m => m || fetch(r)));
});
