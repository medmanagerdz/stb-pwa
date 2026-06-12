const CACHE_NAME = 'stb-player-v2';

const PRECACHE = [
    './',
    './index.html',
    './css/styles.css',
    './js/portal-service.js',
    './js/player.js',
    './js/app.js',
    './manifest.json'
];

self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE))
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);

    // Cache-first for app shell assets
    if (PRECACHE.some(p => url.pathname.endsWith(p.replace('./', '/')))) {
        event.respondWith(
            caches.match(event.request).then(r => r || fetch(event.request))
        );
        return;
    }

    // Network-first for everything else (API calls, streams)
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
