// Офлайн-копия страницы. Сначала сеть, поэтому обновления видны сразу;
// если сети нет или она отвечает дольше четырёх секунд — кэш.
const PREFIX = 'rem-planner-';
const CACHE = `${PREFIX}v2`;
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'css/style.css',
  'js/model.js',
  'js/merge.js',
  'js/seeds.js',
  'js/calc.js',
  'js/export.js',
  'js/storage.js',
  'js/files.js',
  'js/ui.js',
  'js/core.js',
  'js/views/home.js',
  'js/views/work.js',
  'js/views/money.js',
  'js/views/supply.js',
  'js/views/control.js',
  'js/views/house.js',
  'js/views/data.js',
  'js/app.js',
];
const TIMEOUT_MS = 4000;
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

async function networkFirst(event) {
  const cache = await caches.open(CACHE);
  const network = fetch(event.request).then(async (response) => {
    if (response.ok) await cache.put(event.request, response.clone());
    return response;
  });
  // Медленный ответ всё равно обновит кэш, даже если показана сохранённая копия.
  event.waitUntil(network.catch(() => {}));
  const slow = new Promise((resolve) => { setTimeout(resolve, TIMEOUT_MS); });
  const response = await Promise.race([network, slow]).catch(() => null);
  return response || (await cache.match(event.request)) || network;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method === 'GET' && URLS.includes(event.request.url)) {
    event.respondWith(networkFirst(event));
  }
});
