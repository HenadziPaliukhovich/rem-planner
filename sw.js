// Офлайн-копия страницы. Сначала сеть, при её отсутствии — кэш, поэтому обновления видны сразу.
const PREFIX = 'rem-planner-';
const CACHE = `${PREFIX}v1`;
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/model.js',
  'js/calc.js',
  'js/storage.js',
  'js/ui.js',
  'js/app.js',
];
const URLS = ASSETS.map((path) => new URL(path, self.location).href);

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(URLS.map((url) => new Request(url, { cache: 'reload' })))));
});

// Удаляем только свои старые кэши: на том же адресе могут жить другие проекты.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names
      .filter((name) => name.startsWith(PREFIX) && name !== CACHE)
      .map((name) => caches.delete(name))))
    .then(() => self.clients.claim()));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method === 'GET' && URLS.includes(event.request.url)) {
    event.respondWith(networkFirst(event.request));
  }
});
