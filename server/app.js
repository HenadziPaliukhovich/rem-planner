// HTTP-сервер: раздаёт программу и обменивается записями и файлами с устройствами.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { join, extname } = require('node:path');
const { createHash } = require('node:crypto');
const { version } = require('../package.json');
const { createAuth, createThrottle, verifyPassword, SESSION_MS } = require('./auth.js');
const { list, timeOf } = require('./backup.js');

const ROOT = join(__dirname, '..');
const { FILE_TYPES, isId } = globalThis.Rem.model;
const MAX_JSON = 8 * 1024 * 1024;
const MAX_FILE = 21 * 1024 * 1024;
const MAX_CHANGES = 500;
// На столько часы устройства могут отличаться от серверных без поправки.
const CLOCK_TOLERANCE = 30000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json; charset=utf-8' };

class HttpError extends Error {
  constructor(status, message, data = {}) {
    super(message);
    Object.assign(this, { status, data });
  }
}

// Только файлы самой программы: ни сервер, ни тесты наружу не отдаются.
function staticFiles() {
  const files = new Map();
  const add = (name) => files.set(`/${name}`, { type: TYPES[extname(name)], body: fs.readFileSync(join(ROOT, name)) });
  ['manifest.webmanifest', 'sw.js', 'index.html'].forEach(add);
  for (const dir of ['css', 'js', 'icons']) {
    for (const name of fs.readdirSync(join(ROOT, dir), { recursive: true })) if (TYPES[extname(name)]) add(`${dir}/${name}`);
  }
  const page = files.get('/index.html');
  const html = page.body.toString('utf8');
  // По этой отметке программа понимает, что рядом есть сервер.
  page.body = Buffer.from(html.replace('<meta name="rem-server" content="">', `<meta name="rem-server" content="${version}">`));
  if (page.body.equals(Buffer.from(html))) throw new Error('В index.html нет отметки rem-server');
  files.set('/', page);
  return files;
}

const SECURITY = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; "
    + "manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};

function createApp({ store, backupDir, trustProxy = false, allowHttp = false, maxStorage = 10 * 1024 ** 3, log = () => {} }) {
  const auth = createAuth(store.db);
  const throttle = createThrottle();
  const files = staticFiles();
  let hashing = 0;

  function send(res, status, body, headers = {}) {
    const json = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(json), ...headers });
    res.end(json);
  }

  async function readJson(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Нужен JSON');
    if (Number(req.headers['content-length']) > MAX_JSON) throw new HttpError(413, 'Слишком большой запрос');
    const parts = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > MAX_JSON) throw new HttpError(413, 'Слишком большой запрос');
      parts.push(part);
    }
    try {
      const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (data === null || typeof data !== 'object') throw new Error();
      return data;
    } catch {
      throw new HttpError(400, 'Это не JSON');
    }
  }

  const isHttps = (req) => trustProxy && req.headers['x-forwarded-proto'] === 'https';
  // Прокси дописывает адрес клиента в конец списка; то, что прислал сам клиент, стоит раньше и веры не имеет.
  const clientIp = (req) => (trustProxy && (req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || req.socket.remoteAddress;
  // С __Host- браузер сам проверяет, что cookie пришла по HTTPS и только с этого адреса.
  const cookieName = (req) => (isHttps(req) ? '__Host-rem' : 'rem');
  const cookie = (req, value, age) => `${cookieName(req)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${isHttps(req) ? '; Secure' : ''}`;
  const readCookie = (req) => (req.headers.cookie || '').split(';').map((part) => part.trim().split('='))
    .find(([name]) => name === cookieName(req))?.[1];

  // Чужой сайт не может поставить свой заголовок без разрешения, а браузер честно называет источник запроса.
  function checkSource(req) {
    const site = req.headers['sec-fetch-site'];
    const { origin } = req.headers;
    const foreign = (site && site !== 'same-origin') || (origin && URL.canParse(origin) && new URL(origin).host !== req.headers.host) || origin === 'null';
    if (foreign || req.headers['x-rem'] !== '1') throw new HttpError(403, 'Запрос с чужой страницы');
  }

  function requireSession(req, res) {
    const session = auth.session(readCookie(req));
    if (!session) throw new HttpError(401, 'Нужно войти');
    if (session.renew) res.setHeader('Set-Cookie', cookie(req, readCookie(req), SESSION_MS / 1000));
    req.user = session.name;
    return session;
  }

  // Проверка пароля дорогая по памяти, поэтому одновременно идёт не больше трёх.
  async function slowly(action) {
    if (hashing >= 3) throw new HttpError(429, 'Слишком много попыток входа. Повторите через минуту');
    hashing += 1;
    try {
      return await action();
    } finally {
      hashing -= 1;
    }
  }

  async function login(req, res) {
    const { name, password } = await readJson(req);
    if (typeof name !== 'string' || typeof password !== 'string' || name.length > 200 || password.length > 200) throw new HttpError(400, 'Введите имя и пароль');
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
    if (!isHttps(req) && !local && !allowHttp) throw new HttpError(403, 'Вход работает только по HTTPS: иначе пароль и данные может прочитать кто угодно в сети');
    const ip = clientIp(req);
    const keys = [`ip ${ip}`, `name ${ip} ${name.trim()}`];
    const wait = Math.max(...keys.map(throttle.wait));
    if (wait) throw new HttpError(429, `Слишком много попыток. Повторите через ${Math.ceil(wait / 60)} мин.`, { retryAfter: wait });
    const user = await slowly(() => auth.login(name, password));
    if (!user) {
      keys.forEach(throttle.fail);
      log({ level: 'warn', event: 'login-failed', ip });
      throw new HttpError(401, 'Неверное имя или пароль');
    }
    keys.forEach(throttle.reset);
    const token = auth.openSession(user, req.headers['user-agent'] || '');
    log({ level: 'info', event: 'login', user: user.name });
    send(res, 200, { user: user.name, empty: store.empty() }, { 'Set-Cookie': cookie(req, token, SESSION_MS / 1000) });
  }

  async function sync(req, res) {
    const session = requireSession(req, res);
    const data = await readJson(req);
    const now = Date.now();
    if (data.version !== globalThis.Rem.model.VERSION) throw new HttpError(409, 'На сервере другая версия программы: обновите страницу');
    if (!Array.isArray(data.changes) || data.changes.length > MAX_CHANGES || !Number.isInteger(data.cursor) || data.cursor < 0) throw new HttpError(400, 'Неверный запрос');
    if (!data.clockChecked && !(Math.abs(Number(data.now) - now) <= CLOCK_TOLERANCE)) {
      send(res, 409, { error: 'Часы устройства отличаются', clock: now });
      return;
    }
    // Другая база (восстановлена из копии) или позиция из будущего: устройство должно сверить всё заново.
    if (data.epoch !== store.epoch() || data.cursor > store.rev()) {
      send(res, 409, { error: 'База на сервере сменилась', epoch: store.epoch() });
      return;
    }
    let result;
    try {
      result = store.sync({ changes: data.changes, cursor: data.cursor, by: session.name, now });
    } catch (error) {
      if (error.code === 'ERR_SQLITE_ERROR') throw error;
      throw new HttpError(400, error.message);
    }
    const last = list(backupDir).at(-1);
    send(res, 200, { ...result, user: session.name, now: Date.now(), backup: last ? timeOf(last) : 0 });
  }

  async function putFile(req, res, id) {
    requireSession(req, res);
    const type = req.headers['content-type'];
    const size = Number(req.headers['content-length']);
    if (!FILE_TYPES.includes(type)) throw new HttpError(415, 'Можно хранить только фото и PDF');
    if (!Number.isInteger(size) || size <= 0) throw new HttpError(411, 'Нужен размер файла');
    if (size > MAX_FILE) throw new HttpError(413, 'Файл слишком большой');
    if (store.file(id)) {
      req.resume();
      send(res, 200, {});
      return;
    }
    if (store.filesSize() + size > maxStorage) throw new HttpError(507, 'На сервере закончилось место для фото');
    const part = store.filePath(`${id}.${process.hrtime.bigint()}.part`);
    try {
      await pipeline(req, fs.createWriteStream(part, { mode: 0o600, flush: true }));
      if (fs.statSync(part).size !== size) throw new HttpError(400, 'Файл пришёл не целиком');
      store.addFile({ id, type, size, part });
    } catch (error) {
      fs.rmSync(part, { force: true });
      if (error.code === 'ENOSPC') throw new HttpError(507, 'На сервере закончилось место для фото');
      throw error;
    }
    send(res, 201, {});
  }

  function getFile(req, res, id) {
    requireSession(req, res);
    const file = store.file(id);
    if (!file) throw new HttpError(404, 'Файла нет на сервере');
    res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.size, 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment' });
    return pipeline(fs.createReadStream(store.filePath(id)), res);
  }

  function getStatic(req, res, path) {
    const file = files.get(path);
    if (!file) throw new HttpError(404, 'Нет такой страницы');
    // no-cache: браузер спрашивает каждый раз, поэтому обновление сервера видно сразу.
    file.etag ||= `"${createHash('sha256').update(file.body).digest('base64url').slice(0, 27)}"`;
    const headers = { ETag: file.etag, 'Cache-Control': 'no-cache' };
    if (req.headers['if-none-match'] === file.etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Type': file.type, 'Content-Length': file.body.length });
    res.end(req.method === 'HEAD' ? '' : file.body);
  }

  async function route(req, res, path) {
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (path === '/healthz' && read) {
      store.db.prepare('SELECT value FROM meta').get();
      send(res, 200, { ok: true, version });
      return;
    }
    if (!path.startsWith('/api/')) {
      if (!read) throw new HttpError(405, 'Так нельзя');
      getStatic(req, res, path);
      return;
    }
    if (!read) checkSource(req);
    const [, , name, id] = path.split('/');
    const key = `${req.method} ${name}`;
    if (key === 'POST login') await login(req, res);
    else if (key === 'GET session') {
      const session = requireSession(req, res);
      send(res, 200, { user: session.name, epoch: store.epoch(), empty: store.empty(), now: Date.now() });
    } else if (key === 'POST sync') await sync(req, res);
    else if (key === 'POST logout') {
      const session = auth.session(readCookie(req));
      if (session) auth.closeSession(session.hash);
      send(res, 200, {}, { 'Set-Cookie': cookie(req, '', 0) });
    } else if (key === 'POST logout-others') {
      const session = requireSession(req, res);
      send(res, 200, { closed: auth.closeOthers(session, session.hash) });
    } else if (key === 'POST password') {
      const session = requireSession(req, res);
      const { current, next } = await readJson(req);
      const throttleKey = `password ${session.id}`;
      if (throttle.wait(throttleKey)) throw new HttpError(429, 'Слишком много попыток. Повторите позже');
      if (typeof current !== 'string' || current.length > 200 || !(await slowly(() => verifyPassword(current, session.password)))) {
        throttle.fail(throttleKey);
        throw new HttpError(400, 'Нынешний пароль неверный');
      }
      throttle.reset(throttleKey);
      await auth.setPassword(session, next, session.hash).catch((error) => { throw new HttpError(400, error.message); });
      send(res, 200, {});
    } else if (key === 'DELETE conflicts') {
      requireSession(req, res);
      if (!/^\d{1,15}$/.test(id || '')) throw new HttpError(400, 'Неверный запрос');
      store.dismiss(Number(id));
      send(res, 200, {});
    } else if (name === 'files' && isId(id) && ['GET', 'PUT'].includes(req.method)) {
      await (req.method === 'PUT' ? putFile(req, res, id) : getFile(req, res, id));
    } else throw new HttpError(404, 'Нет такого адреса');
  }

  const server = http.createServer({ requestTimeout: 300000, headersTimeout: 20000, keepAliveTimeout: 65000, maxHeaderSize: 16384 }, async (req, res) => {
    const started = Date.now();
    const path = req.url.split('?')[0];
    for (const [name, value] of Object.entries(SECURITY)) res.setHeader(name, value);
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    // В журнал не попадают ни содержимое, ни cookie, ни адреса отдельных файлов.
    res.on('close', () => {
      if (path === '/healthz' || (!path.startsWith('/api/') && res.statusCode < 400)) return;
      log({ level: res.statusCode >= 500 ? 'error' : 'info', event: 'request', method: req.method, path: path.split('/').slice(0, 3).join('/').slice(0, 80),
        status: res.writableFinished ? res.statusCode : 'aborted', ms: Date.now() - started, user: req.user });
    });
    try {
      await route(req, res, path);
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      const status = error.status || 500;
      if (status === 500 && !req.destroyed) log({ level: 'error', event: 'failure', message: error.message, stack: error.stack });
      // Тело могло остаться непрочитанным: соединение для следующего запроса не годится.
      send(res, status, { error: status === 500 ? 'Ошибка сервера' : error.message, ...error.data },
        { ...(req.complete ? {} : { Connection: 'close' }), ...(error.data?.retryAfter ? { 'Retry-After': error.data.retryAfter } : {}) });
    }
  });
  server.auth = auth;
  return server;
}

module.exports = { createApp };
