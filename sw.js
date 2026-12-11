/* ==========================================================================
   EbookHub Service Worker — Fast Static & Media Caching (PWA)
   - Cache-First: aset statis (CSS, JS, gambar, font, CDN SDK, cover produk)
   - Network-First: navigasi halaman HTML (fallback ke offline.html)
   - Bypass penuh: API Supabase, Auth, Edge Functions, Midtrans, Analytics
   ========================================================================== */

const STATIC_CACHE = "ebookhub-static-v26";
const MEDIA_CACHE = "ebookhub-media-v1";
const PAGE_CACHE = "ebookhub-pages-v26";
const MAX_MEDIA_ENTRIES = 80;

const PRECACHE_URLS = [
    "./offline.html",
    "./assets/images/logo/logo.svg",
    "./assets/images/banners/banner-1.webp"
];

self.addEventListener("install", event => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then(cache => cache.addAll(PRECACHE_URLS).catch(() => {}))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", event => {
    const keep = new Set([STATIC_CACHE, MEDIA_CACHE, PAGE_CACHE]);
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => !keep.has(k)).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

function trimCache(cacheName, maxEntries) {
    caches.open(cacheName).then(cache => {
        cache.keys().then(keys => {
            if (keys.length > maxEntries) {
                cache.delete(keys[0]).then(() => trimCache(cacheName, maxEntries));
            }
        });
    }).catch(() => {});
}

function shouldBypass(url) {
    const host = url.hostname;
    const path = url.pathname;
    if (host.includes("midtrans.com") || host.includes("googletagmanager.com") || host.includes("google-analytics.com") || host.includes("accounts.google.com")) {
        return true;
    }
    if (host.endsWith("supabase.co") && !path.includes("/storage/v1/object/public/")) {
        return true;
    }
    return false;
}

function isCacheFirstStatic(url, request) {
    if (url.origin === self.location.origin) {
        return /\.(?:css|js|webp|png|jpg|jpeg|svg|ico|woff2?)$/i.test(url.pathname);
    }
    if (url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com" || url.hostname === "cdn.jsdelivr.net") {
        return true;
    }
    return request.destination === "font";
}

function isSupabasePublicMedia(url) {
    return url.hostname.endsWith("supabase.co") && url.pathname.includes("/storage/v1/object/public/");
}

self.addEventListener("fetch", event => {
    const { request } = event;
    if (request.method !== "GET") return;

    let url;
    try {
        url = new URL(request.url);
    } catch (_) {
        return;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (shouldBypass(url)) return;

    // 1. HTML Navigation: Network-First agar selalu dapat versi terbaru, fallback cache / offline.html
    if (request.mode === "navigate") {
        event.respondWith(
            fetch(request)
                .then(res => {
                    if (res && res.ok && res.type === "basic") {
                        const clone = res.clone();
                        caches.open(PAGE_CACHE).then(cache => cache.put(request, clone)).catch(() => {});
                    }
                    return res;
                })
                .catch(async () => {
                    const cached = await caches.match(request);
                    if (cached) return cached;
                    return caches.match("./offline.html");
                })
        );
        return;
    }

    // 2. Public Product Covers & Avatars (Supabase Storage): Cache-First (hemat egress & 0 ms repeat load)
    if (isSupabasePublicMedia(url)) {
        event.respondWith(
            caches.open(MEDIA_CACHE).then(async cache => {
                const cached = await cache.match(request);
                if (cached) return cached;
                const res = await fetch(request);
                if (res && (res.ok || res.type === "opaque")) {
                    cache.put(request, res.clone()).catch(() => {});
                    trimCache(MEDIA_CACHE, MAX_MEDIA_ENTRIES);
                }
                return res;
            })
        );
        return;
    }

    // 3. Static Assets (CSS, JS, WebP, SVG, Fonts, jsDelivr): Cache-First
    if (isCacheFirstStatic(url, request)) {
        event.respondWith(
            caches.open(STATIC_CACHE).then(async cache => {
                const cached = await cache.match(request);
                if (cached) return cached;
                const res = await fetch(request);
                if (res && (res.ok || res.type === "opaque")) {
                    cache.put(request, res.clone()).catch(() => {});
                }
                return res;
            })
        );
    }
});
