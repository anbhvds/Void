/* Void Calendar Service Worker */
const APP_VERSION = "2.2.1";
const CORE_CACHE = `void-calendar-core-v${APP_VERSION}`;
const STATIC_CACHE = "void-calendar-assets-v1";
const TEXTURE_CACHE = "void-calendar-textures-v1";

const CORE_ASSETS = [
  "./",
  "./index.html",
  `./css/styles.css?v=${APP_VERSION}`,
  `./js/app.js?v=${APP_VERSION}`,
  "./manifest.json"
];

const STATIC_ASSETS = [
  "./assets/icons/favicon-32.png",
  "./assets/icons/apple-touch-icon.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-512.png",
  "./assets/audio/startup.mp3",
  "./assets/audio/jingle.mp3",
  "./assets/audio/newyear.mp3",
  "./assets/fonts/GoogleSans-Variable.ttf",
  "./assets/fonts/GoogleSans-Italic-Variable.ttf"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CORE_CACHE).then((cache) => cache.addAll(CORE_ASSETS)),
      caches.open(STATIC_CACHE).then((cache) =>
        Promise.allSettled(STATIC_ASSETS.map((url) => cache.add(url)))
      )
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  const keep = new Set([CORE_CACHE, STATIC_CACHE, TEXTURE_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Always check live version.json so update detection stays instant
  if (url.origin === self.location.origin && url.pathname.endsWith("/version.json")) {
    event.respondWith(fetch(req, { cache: "no-store" }));
    return;
  }

  // Lazy-cache Hyper Realism Earth textures from jsDelivr for offline reuse
  if ((url.origin === self.location.origin && url.pathname.includes("/assets/textures/")) || url.hostname === "cdn.jsdelivr.net") {
    event.respondWith(
      caches.open(TEXTURE_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && (res.ok || res.type === "opaque")) {
              cache.put(req, res.clone());
            }
            return res;
          });
        })
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Cache-first for heavy unchanging static assets (audio, fonts, icons)
  if (
    url.pathname.includes("/assets/audio/") ||
    url.pathname.includes("/assets/fonts/") ||
    url.pathname.includes("/assets/icons/")
  ) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // Network-first for HTML, CSS, JS & manifest (fresh online, seamless offline fallback)
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CORE_CACHE).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === "navigate") return caches.match("./index.html");
          return undefined;
        })
      )
  );
});
