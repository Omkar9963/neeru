// Keeps the app's own files so it opens at once. Satellite and weather data always come from the network.
const NAME = 'neeru-app-2'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('neeru-app-') && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return
  const keep = (r) => { if (r.ok) { const c = r.clone(); caches.open(NAME).then((s) => s.put(e.request, c)) } return r }
  e.respondWith(/\/assets\//.test(u.pathname) ? caches.match(e.request).then((h) => h || fetch(e.request).then(keep)) : fetch(e.request, { cache: 'no-cache' }).then(keep).catch(() => caches.match(e.request, { ignoreSearch: true })))
})
