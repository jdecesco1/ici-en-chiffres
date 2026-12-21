const version = 'a-deux-pas-shell-v36';
const assets = ['./', './style.css', './app.mjs', './runtime.mjs', './health.mjs', './insee.mjs', './local-data.mjs', './bodacc.mjs', './urbanisme.mjs', './marches.mjs', './address-map.mjs', './incidence.mjs', './pollen.mjs', './violences.mjs', './road.mjs', './map.mjs', './regions.json', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
const shellUrls = new Set(assets.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(assets)));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('a-deux-pas-shell-') && key !== version).map(key => caches.delete(key))
  )));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shellUrls.has(event.request.url)) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(version);
    return (await cache.match(event.request)) || Response.error();
  }));
});
