// Офлайн-копия страницы. Сама страница — сначала из сети, поэтому обновления видны сразу;
// если сети нет или она отвечает дольше четырёх секунд — из кэша.
// Скрипты и стили — сразу из кэша: версия в их адресе не даёт новой странице получить старый скрипт.
// Прокси перед остановленным сервером отвечает ошибкой 5xx: для страницы это то же, что нет сети.
// Версия та же, что в package.json и index.html (это проверяет тест).
const VERSION = '2.0.2';
const PREFIX = 'rem-planner-';
const CACHE = `${PREFIX}${VERSION}`;
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'css/style.css',
  'js/theme.js',
  'js/model.js',
  'js/merge.js',
  'js/seeds.js',
  'js/calc.js',
  'js/export.js',
  'js/storage.js',
  'js/files.js',
  'js/ui.js',
  'js/core.js',
  'js/sync.js',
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
const URLS = ASSETS.map((path) => new URL(/^(js|css)\//.test(path) ? `${path}?v=${VERSION}` : path, self.location).href);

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

// Страница новой версии ищет новые скрипты. Пока её набор не установлен, в прежнем ей не место: без сети она не открылась бы.
const isOwn = async (response) => !/^text\/html/.test(response.headers.get('content-type') || '') || (await response.text()).includes(`js/app.js?v=${VERSION}"`);

async function respond(event) {
  const cache = await caches.open(CACHE);
  const saved = event.request.url.includes('?v=') && await cache.match(event.request);
  if (saved) return saved;
  const network = fetch(event.request).then(async (response) => {
    if (response.status >= 500) throw new Error(`Сервер ответил ${response.status}`);
    if (response.ok && await isOwn(response.clone())) await cache.put(event.request, response.clone());
    return response;
  });
  // Медленный ответ всё равно обновит кэш, даже если показана сохранённая копия.
  event.waitUntil(network.catch(() => {}));
  const slow = new Promise((resolve) => { setTimeout(resolve, TIMEOUT_MS); });
  const response = await Promise.race([network, slow]).catch(() => null);
  return response || (await cache.match(event.request)) || network;
}

self.addEventListener('fetch', (event) => {
  // В адресе страницы есть и открытый раздел (#expenses): без сети она должна открыться на любом.
  if (event.request.method === 'GET' && URLS.includes(event.request.url.split('#')[0])) {
    event.respondWith(respond(event));
  }
});
