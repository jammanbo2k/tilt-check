// 서비스워커 (build.mjs가 버전·파일 목록을 채움) — 앱 셸 전체 프리캐시, 캐시 우선
const VERSION = 'b255c75329ce';
const PREFIX = self.registration.scope.includes('/beta/') ? 'tc-beta-' : 'tilt-check-'; // 시험판은 정식판 캐시를 지우지 않게
const CACHE = PREFIX + VERSION;
const FILES = ["./","./app.js","./icons/icon-192.png","./icons/icon-512.png","./icons/icon.svg","./index.html","./manifest.webmanifest","./styles.css"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // 동기화 API 등은 네트워크로
  if (url.pathname.includes('/api/')) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()));
    }),
  );
});
