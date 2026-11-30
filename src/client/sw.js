/*
 * Service Worker：只缓存应用外壳（页面、脚本、样式、图标）。
 * 绝不缓存 /api/ 下的任何内容——会话、词语、身份、实时状态都只走网络。
 * 本文件是模板，构建时由 scripts/vite-sw-plugin.ts 注入资源清单。
 */
const CACHE = "__CACHE__";
const ASSETS = "__ASSETS__";

self.addEventListener("install", (event) => {
  // 不调用 skipWaiting：新版本安装后先等待，由页面提示用户、在合适的时机再切换
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // 交给浏览器直接走网络

  // 词库管理后台是单独的页面，不走游戏外壳的缓存
  if (url.pathname.startsWith("/admin")) return;

  if (request.mode === "navigate") {
    // 页面：缓存优先，保证弱网与离线时也能立刻打开外壳；新版本由更新流程切换
    event.respondWith(caches.match("/", { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
    return;
  }
  if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
  }
});
