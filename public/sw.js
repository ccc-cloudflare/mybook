// mybook PWA service worker
// 策略：靜態殼預快取（離線可開）；/api、/auth、/oauth、/img 永遠走網路，
// 登入狀態與私人內容不進快取，換帳號不會看到別人的資料。
const CACHE = 'mybook-shell-v6';
const SHELL = [
  '/',
  '/app.js',
  '/i18n.js',
  '/style.css',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/vendor/marked.min.js',
  '/vendor/purify.min.js',
  '/vendor/katex.min.js',
  '/vendor/katex.min.css',
  // mermaid（2.67MB）不預快取：首次用到時走下面的快取優先+背景更新，之後離線可用
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (/^\/(api|auth|oauth|img)\//.test(url.pathname) || url.pathname === '/share') {
    return; // 網路直達，不快取
  }
  if (event.request.mode === 'navigate') {
    // 頁面導覽：網路優先，離線時回快取殼
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }
  // app.js/style.css/manifest 跟著部署走：網路優先，離線才用快取，
  // 避免新 index.html 配舊 JS（例如三區介面第一次開啟壞掉）
  if (['/app.js', '/i18n.js', '/admin.js', '/admin.html', '/style.css', '/manifest.json'].includes(url.pathname)) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }
  // 其餘靜態資源（圖示、vendor）：快取優先，背景更新
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
