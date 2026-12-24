// Sirve la aplicación cuando no hay señal. Los datos no pasan por acá: de eso se ocupa la aplicación.
const CACHE = 'en-marcha';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
    const { pathname, origin } = new URL(event.request.url);
    const isPage = event.request.mode === 'navigate', isAsset = pathname.startsWith('/assets/');
    if (origin === location.origin && (isPage || isAsset)) event.respondWith(isPage ? page(event.request) : asset(event.request));
});

/** La página se pide siempre a la red. Si cambió de versión, lo que había guardado ya no sirve. */
async function page(request) {
    const cache = await caches.open(CACHE);
    const saved = await cache.match('/');
    try {
        const fresh = await fetch(request);
        if (fresh.ok && saved && await saved.clone().text() !== await fresh.clone().text()) {
            for (const key of await cache.keys()) await cache.delete(key);
            await cache.put('/', fresh.clone());
        }
        return fresh;
    } catch (error) {
        if (saved) return saved;
        throw error;
    }
}

/** El nombre de estos archivos cambia con su contenido: el que está guardado es el bueno. */
async function asset(request) {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request);
    if (saved) return saved;
    const fresh = await fetch(request);
    if (fresh.ok) await cache.put(request, fresh.clone());
    return fresh;
}
