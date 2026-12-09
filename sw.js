// Safe cleanup Service Worker: removes any legacy third-party service worker
self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", event => {
    event.waitUntil(
        self.registration.unregister().then(() => self.clients.matchAll()).then(clients => {
            clients.forEach(client => client.navigate(client.url));
        })
    );
});
