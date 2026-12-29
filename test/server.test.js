'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { openStore } = require('../server/store.js');
const { createApp } = require('../server/app.js');
const { createThrottle } = require('../server/auth.js');
const { backup, restore, list, lockPath } = require('../server/backup.js');

const { blank, VERSION, parseState } = globalThis.Rem.model;
const PASSWORD = 'pravilnyi-parol';
const task = (id, updated, title, more = {}) => ({ kind: 'tasks', record: { id, updated, ...blank('tasks', { title, ...more }) } });
const gone = (id, updated) => ({ kind: 'tasks', id, updated, deleted: true });

const folder = (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'rem-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

async function start(t, options = {}) {
  const dir = options.dir || folder(t);
  const store = openStore(dir);
  const logs = [];
  const server = createApp({ store, backupDir: join(dir, 'backups'), log: (entry) => logs.push(entry), ...options });
  if (!server.auth.findUser('Анна')) await server.auth.addUser('Анна', PASSWORD);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    store.close();
  };
  t.after(stop);
  const call = async (method, path, { body, cookie = '', headers = {} } = {}) => {
    const response = await fetch(base + path, { method, headers: { 'x-rem': '1', cookie, ...(typeof body === 'object' && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body && typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body });
    return { status: response.status, headers: response.headers, data: await response.clone().json().catch(() => null), response };
  };
  const login = async (name = 'Анна', password = PASSWORD, headers) => call('POST', '/api/login', { body: { name, password }, headers });
  const signIn = async () => (await login()).headers.get('set-cookie').split(';')[0];
  const sync = (cookie, changes = [], cursor = 0, more = {}) => call('POST', '/api/sync', { cookie, body: { version: VERSION, epoch: store.epoch(), cursor, changes, now: Date.now(), ...more } });
  return { dir, store, server, base, call, login, signIn, sync, stop, logs };
}

test('раздаются только файлы программы, с защитными заголовками', async (t) => {
  const { call, base } = await start(t);
  const page = await fetch(`${base}/`);
  assert.match(await page.text(), /<meta name="rem-server" content="\d/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const again = await fetch(`${base}/`, { headers: { 'if-none-match': page.headers.get('etag') } });
  assert.equal(again.status, 304);
  for (const path of ['/server/app.js', '/package.json', '/data/rem-planner.db', '/.git/config', '/js/../server/app.js', '/js/%2e%2e/package.json', '//etc/passwd']) {
    assert.equal((await call('GET', path)).status, 404, path);
  }
  assert.deepEqual((await call('GET', '/healthz')).data.ok, true);
});

test('без входа данных нет, с неверным паролем входа нет, чужая страница не проходит', async (t) => {
  const { call, login, signIn, sync } = await start(t);
  for (const [method, path] of [['GET', '/api/session'], ['POST', '/api/sync'], ['PUT', '/api/files/a'], ['GET', '/api/files/a'], ['DELETE', '/api/conflicts/1'], ['POST', '/api/password'], ['POST', '/api/logout-others']]) {
    assert.equal((await call(method, path, { body: method === 'GET' ? undefined : {} })).status, 401, path);
  }
  assert.equal((await login('Анна', 'nevernyi-parol')).status, 401);
  assert.equal((await login('Никто', PASSWORD)).data.error, 'Неверное имя или пароль');
  const response = await login();
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const cookie = await signIn();
  assert.equal((await sync(cookie)).status, 200);
  for (const headers of [{ 'x-rem': '' }, { origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await call('POST', '/api/sync', { cookie, headers, body: {} })).status, 403, JSON.stringify(headers));
  }
  await call('POST', '/api/logout', { cookie, body: {} });
  assert.equal((await sync(cookie)).status, 401);
});

test('перебор паролей упирается в паузу, верный пароль её не обходит', async (t) => {
  const { login } = await start(t, { trustProxy: true });
  const from = (ip) => ({ 'x-forwarded-for': `203.0.113.99, ${ip}`, 'x-forwarded-proto': 'https' });
  for (let index = 0; index < 5; index += 1) assert.equal((await login('Анна', `ne-tot-parol-${index}`, from('198.51.100.1'))).status, 401);
  const blocked = await login('Анна', PASSWORD, from('198.51.100.1'));
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  // Другой адрес не страдает; cookie за HTTPS-прокси защищена.
  const other = await login('Анна', PASSWORD, from('198.51.100.2'));
  assert.match(other.headers.get('set-cookie'), /^__Host-rem=.*; Secure$/);
});

test('пауза растёт и заканчивается', () => {
  let time = 0;
  const throttle = createThrottle({ free: 3, now: () => time });
  for (let index = 0; index < 3; index += 1) throttle.fail('a');
  assert.equal(throttle.wait('a'), 60);
  time += 60000;
  assert.equal(throttle.wait('a'), 0);
  throttle.fail('a');
  assert.equal(throttle.wait('a'), 120);
  throttle.reset('a');
  assert.equal(throttle.wait('a'), 0);
});

test('без HTTPS вход возможен только с самого компьютера', async (t) => {
  const { base } = await start(t);
  const status = await new Promise((resolve, reject) => {
    const request = http.request(`${base}/api/login`, { method: 'POST', headers: { host: '192.168.1.5:8080', 'x-rem': '1', 'content-type': 'application/json' } }, (response) => resolve(response.statusCode));
    request.on('error', reject);
    request.end(JSON.stringify({ name: 'Анна', password: PASSWORD }));
  });
  assert.equal(status, 403);
});

test('новый пароль закрывает остальные сеансы', async (t) => {
  const { call, login, signIn, sync } = await start(t);
  const [phone, laptop] = [await signIn(), await signIn()];
  assert.equal((await call('POST', '/api/password', { cookie: phone, body: { current: 'x', next: 'novyi-parol-1' } })).status, 400);
  assert.equal((await call('POST', '/api/password', { cookie: phone, body: { current: PASSWORD, next: 'korotkii' } })).status, 400);
  assert.equal((await call('POST', '/api/password', { cookie: phone, body: { current: PASSWORD, next: 'novyi-parol-1' } })).status, 200);
  assert.equal((await sync(phone)).status, 200);
  assert.equal((await sync(laptop)).status, 401);
  assert.equal((await login()).status, 401);
  assert.equal((await login('Анна', 'novyi-parol-1')).status, 200);
});

test('обмен: правки складываются, более поздняя побеждает, удаление доходит', async (t) => {
  const { signIn, sync, store } = await start(t);
  const cookie = await signIn();
  const first = await sync(cookie, [task('a', 10, 'Опалубка'), task('b', 10, 'Арматура')]);
  assert.deepEqual([first.data.changes, first.data.more], [[], false]);
  const second = await sync(cookie, [task('a', 20, 'Опалубка готова')], 0);
  assert.deepEqual(second.data.changes.map(({ record }) => record.id), ['b']);
  const old = await sync(cookie, [task('a', 15, 'Старая правка')], second.data.cursor);
  assert.equal(old.data.changes.length, 0);
  assert.equal(store.state().tasks.find(({ id }) => id === 'a').title, 'Опалубка готова');
  await sync(cookie, [gone('b', 30)], first.data.cursor);
  const { data } = await sync(cookie, [], first.data.cursor);
  assert.deepEqual(data.changes.map((change) => change.id || change.record.id).sort(), ['a', 'b']);
  assert.deepEqual(data.changes.find(({ id }) => id === 'b'), gone('b', 30));
});

test('устройство, отправившее старую версию, получает новую обратно', async (t) => {
  const { signIn, sync } = await start(t);
  const cookie = await signIn();
  await sync(cookie, [task('a', 20, 'Новая')]);
  const { data } = await sync(cookie, [task('a', 10, 'Старая')], 0);
  assert.deepEqual(data.changes.map(({ record }) => record.title), ['Новая']);
});

test('расхождение: проигравшая версия сохраняется один раз и убирается', async (t) => {
  const { signIn, sync, call } = await start(t);
  const cookie = await signIn();
  const { data: { cursor } } = await sync(cookie, [task('a', 10, 'Общая')]);
  await sync(cookie, [{ ...task('a', 20, 'С телефона'), base: 10 }], cursor);
  const late = { ...task('a', 30, 'С компьютера'), base: 10 };
  const { data } = await sync(cookie, [late], cursor);
  assert.deepEqual(data.conflicts.map(({ lost, kept }) => [lost.title, kept.title]), [['С телефона', 'С компьютера']]);
  // Ответ потерялся, и устройство повторило запрос.
  assert.equal((await sync(cookie, [late], cursor)).data.conflicts.length, 1);
  // Правка против удаления: удалили позже — правку можно вернуть.
  await sync(cookie, [{ ...task('b', 10, 'Стяжка') }]);
  await sync(cookie, [{ ...task('b', 20, 'Стяжка, 6 см'), base: 10 }]);
  const removed = await sync(cookie, [{ ...gone('b', 40), base: 10 }]);
  assert.equal(removed.data.conflicts[0].lost.title, 'Стяжка, 6 см');
  assert.equal(removed.data.conflicts[0].kept, null);
  // Обычная последовательная правка расхождением не считается.
  assert.equal((await sync(cookie, [{ ...task('a', 50, 'Дальше'), base: 30 }])).data.conflicts.length, 2);
  await call('DELETE', `/api/conflicts/${removed.data.conflicts[0].id}`, { cookie });
  assert.equal((await sync(cookie)).data.conflicts.length, 1);
});

test('негодные данные отклоняются целиком', async (t) => {
  const { signIn, sync, store, call } = await start(t);
  const cookie = await signIn();
  const bad = [[{ kind: 'users', record: {} }], [{ kind: 'tasks' }], [task('a', 10, '')], [task('a/b', 10, 'x')], [task('a', -1, 'x')], [task('a', 1, 'x'), task('a', 2, 'y')],
    [{ kind: 'stages', record: { id: 'moon', updated: 1 } }], [{ kind: 'tasks', id: 'a', deleted: true }], [null], 'x', Array.from({ length: 501 }, (_, index) => task(`n${index}`, 1, 'x'))];
  for (const changes of bad) assert.equal((await sync(cookie, changes)).status, 400, JSON.stringify(changes).slice(0, 60));
  assert.equal((await sync(cookie, [task('ok', 10, 'годная'), task('no', 10, '')])).status, 400);
  assert.equal(store.state().tasks.length, 0);
  assert.equal((await call('POST', '/api/sync', { cookie, body: 'x'.repeat(9 * 1024 * 1024), headers: { 'content-type': 'application/json' } }).catch(() => ({ status: 413 }))).status, 413);
  await sync(cookie, [{ kind: 'tasks', record: { ...task('extra', 10, 'лишнее поле').record, admin: true } }]);
  assert.equal(store.state().tasks[0].admin, undefined);
});

test('чужие часы, чужая база и другая версия программы не портят данные', async (t) => {
  const { signIn, sync, store } = await start(t);
  const cookie = await signIn();
  const skewed = await sync(cookie, [task('a', 10, 'x')], 0, { now: Date.now() + 3600000 });
  assert.equal(skewed.status, 409);
  assert.ok(Math.abs(skewed.data.clock - Date.now()) < 5000);
  assert.equal(store.state().tasks.length, 0);
  assert.equal((await sync(cookie, [], 0, { epoch: 'другая' })).data.epoch, store.epoch());
  assert.equal((await sync(cookie, [], 999)).data.epoch, store.epoch());
  assert.equal((await sync(cookie, [], 0, { version: 99 })).status, 409);
});

test('больше тысячи изменений приходят частями', async (t) => {
  const { signIn, sync } = await start(t);
  const cookie = await signIn();
  for (let part = 0; part < 3; part += 1) await sync(cookie, Array.from({ length: 500 }, (_, index) => task(`t${part}-${index}`, 10, 'x')));
  const one = await sync(cookie);
  assert.deepEqual([one.data.changes.length, one.data.more], [1000, true]);
  const two = await sync(cookie, [], one.data.cursor);
  assert.deepEqual([two.data.changes.length, two.data.more], [500, false]);
});

test('фото: сервер просит недостающее, оборванная загрузка следов не оставляет', async (t) => {
  const { signIn, sync, call, base, store, dir } = await start(t);
  const cookie = await signIn();
  const files = [{ id: 'photo1', name: 'chek.jpg', type: 'image/jpeg' }];
  assert.deepEqual((await sync(cookie, [task('a', 10, 'с фото', { files })])).data.wanted, ['photo1']);
  // Связь пропала посреди загрузки.
  await new Promise((resolve) => {
    const request = http.request(`${base}/api/files/photo1`, { method: 'PUT', headers: { 'x-rem': '1', cookie, 'content-type': 'image/jpeg', 'content-length': 100000 } });
    request.on('error', resolve);
    request.write(Buffer.alloc(50000));
    setTimeout(() => request.destroy(), 100);
  });
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  assert.deepEqual(fs.readdirSync(join(dir, 'files')), []);
  assert.deepEqual((await sync(cookie)).data.wanted, ['photo1']);
  const body = Buffer.from('JPEG'.repeat(1000));
  const put = (id, type = 'image/jpeg') => call('PUT', `/api/files/${id}`, { cookie, body, headers: { 'content-type': type } });
  assert.equal((await put('photo1', 'text/html')).status, 415);
  assert.equal((await put('photo1')).status, 201);
  assert.equal((await put('photo1')).status, 200);
  assert.deepEqual((await sync(cookie)).data.wanted, []);
  const { response } = await call('GET', '/api/files/photo1', { cookie });
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), body);
  assert.equal(response.headers.get('content-disposition'), 'attachment');
  for (const id of ['..%2F..%2Fpackage.json', 'a.part', '']) assert.equal((await call('GET', `/api/files/${id}`, { cookie })).status, 404);
  // Лишние фото удаляются, только когда их нет ни в проекте, ни в копиях.
  await sync(cookie, [gone('a', 20)]);
  store.cleanFiles(1000);
  store.cleanFiles(1000, Date.now() + 500);
  assert.ok(store.file('photo1'));
  store.cleanFiles(1000, Date.now() + 2000);
  assert.deepEqual(fs.readdirSync(join(dir, 'files')), []);
});

test('место для фото ограничено', async (t) => {
  const { signIn, call } = await start(t, { maxStorage: 10 });
  const cookie = await signIn();
  assert.equal((await call('PUT', '/api/files/big', { cookie, body: Buffer.alloc(11), headers: { 'content-type': 'image/png' } })).status, 507);
});

test('после перезапуска всё на месте, и сеанс продолжается', async (t) => {
  const dir = folder(t);
  const one = await start(t, { dir });
  const cookie = await one.signIn();
  const { data: { cursor } } = await one.sync(cookie, [task('a', 10, 'До перезапуска'), gone('z', 5)]);
  await one.stop();
  const two = await start(t, { dir });
  assert.equal(two.store.state().tasks[0].title, 'До перезапуска');
  assert.deepEqual(two.store.state().deleted, [{ kind: 'tasks', id: 'z', updated: 5 }]);
  const { data } = await two.sync(cookie, [task('b', 20, 'После')], cursor);
  assert.ok(data.cursor > cursor);
});

test('копия: ротация, проверка и восстановление', async (t) => {
  const one = await start(t);
  const { dir, store } = one;
  const backupDir = join(dir, 'backups');
  const cookie = await one.signIn();
  await one.sync(cookie, [task('a', 10, 'В копии', { files: [{ id: 'p', name: 'p.jpg', type: 'image/jpeg' }] })]);
  await one.call('PUT', '/api/files/p', { cookie, body: Buffer.from('фото'), headers: { 'content-type': 'image/jpeg' } });
  const day = 86400000;
  const from = Date.parse('2030-01-05T03:00:00Z');
  for (let index = 0; index < 100; index += 1) backup(store, backupDir, from + index * day);
  const names = list(backupDir);
  assert.equal(names.length, 14 + 3);
  assert.ok(names.includes('rem-planner-2030-01-05T030000.db'));
  const { name, records } = backup(store, backupDir, from + 200 * day);
  assert.equal(records, 1);

  const epoch = store.epoch();
  await one.sync(cookie, [task('a', 20, 'Испорчено'), task('b', 20, 'После копии')]);
  await one.stop();
  fs.rmSync(join(dir, 'files', 'p'));
  fs.writeFileSync(lockPath(dir), '1');
  assert.throws(() => restore(dir, backupDir, name), /Сервер работает/);
  fs.rmSync(lockPath(dir));
  assert.throws(() => restore(dir, backupDir, 'нет такой'), /нет в/);
  const result = restore(dir, backupDir, name);
  assert.equal(result.records, 1);
  assert.ok(fs.existsSync(result.previous));

  const two = await start(t, { dir });
  assert.equal(two.store.state().tasks[0].title, 'В копии');
  assert.notEqual(two.store.epoch(), epoch);
  assert.equal(fs.readFileSync(join(dir, 'files', 'p'), 'utf8'), 'фото');
  // Телефон присылает то, что было после копии.
  const again = await two.sync(await two.signIn(), [task('b', 20, 'После копии')]);
  assert.equal(again.status, 200);
  assert.equal(two.store.state().tasks.length, 2);
  await two.stop();

  // --rollback: версия из копии важнее более поздней правки с устройства.
  restore(dir, backupDir, name, { rollback: true });
  const three = await start(t, { dir });
  await three.sync(await three.signIn(), [task('a', Date.now() - 60000, 'Испорчено')]);
  assert.equal(three.store.state().tasks[0].title, 'В копии');
});

test('повреждённая копия не восстанавливается, а рабочая база остаётся', async (t) => {
  const one = await start(t);
  const backupDir = join(one.dir, 'backups');
  await one.sync(await one.signIn(), Array.from({ length: 300 }, (_, index) => task(`t${index}`, 10, 'Задача'.repeat(20))));
  const { name } = backup(one.store, backupDir);
  await one.stop();
  const path = join(backupDir, name);
  const bytes = fs.readFileSync(path);
  bytes.fill(0xff, 20000, 60000);
  fs.writeFileSync(path, bytes);
  assert.throws(() => restore(one.dir, backupDir, name));
  const two = openStore(one.dir);
  assert.equal(two.state().tasks.length, 300);
  two.close();
});

test('база новее программы не открывается', (t) => {
  const dir = folder(t);
  const store = openStore(dir);
  store.db.exec('PRAGMA user_version = 99');
  store.close();
  assert.throws(() => openStore(dir), /более новой версией/);
});

test('в журнале нет паролей, cookie и содержимого записей', async (t) => {
  const { signIn, sync, login, logs } = await start(t);
  const cookie = await signIn();
  await login('Анна', 'sekretnyi-nevernyi');
  await sync(cookie, [task('a', 10, 'Личная запись')]);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  const text = JSON.stringify(logs);
  assert.ok(logs.some(({ event }) => event === 'login-failed'));
  for (const secret of [PASSWORD, 'sekretnyi', cookie.split('=')[1], 'Личная запись']) assert.ok(!text.includes(secret));
});

test('выгрузка с сервера открывается самой программой', async (t) => {
  const one = await start(t);
  const cookie = await one.signIn();
  await one.sync(cookie, [task('a', 10, 'Выгрузка', { files: [{ id: 'p', name: 'p.jpg', type: 'image/jpeg' }] })]);
  await one.call('PUT', '/api/files/p', { cookie, body: Buffer.from('фото'), headers: { 'content-type': 'image/jpeg' } });
  await one.stop();
  const file = join(one.dir, 'out.json');
  require('node:child_process').execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(__dirname, '../server/cli.js'), 'export', file],
    { env: { ...process.env, DATA_DIR: one.dir } });
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(parseState(text).tasks[0].title, 'Выгрузка');
  assert.equal(JSON.parse(text).files.p, `data:image/jpeg;base64,${Buffer.from('фото').toString('base64')}`);
});

test('выгрузка: занятое имя и несуществующая папка объясняются по-русски, файл не затирается', async (t) => {
  const one = await start(t);
  await one.stop();
  const file = join(one.dir, 'out.json');
  fs.writeFileSync(file, 'прежний');
  const run = (path) => require('node:child_process').spawnSync(process.execPath,
    ['--disable-warning=ExperimentalWarning', join(__dirname, '../server/cli.js'), 'export', path], { env: { ...process.env, DATA_DIR: one.dir }, encoding: 'utf8' });
  assert.match(run(file).stderr, /уже есть/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'прежний');
  assert.match(run(join(one.dir, 'нет', 'out.json')).stderr, /нет такой папки/);
  assert.equal(run(join(one.dir, 'new.json')).status, 0);
});

test('одно время, разное содержание: оба устройства получают одну и ту же версию', async (t) => {
  // Так бывает у данных первого формата: у всех перенесённых записей одно и то же время.
  const { signIn, sync, store } = await start(t);
  const cookie = await signIn();
  await sync(cookie, [task('a', 1, 'Я — с компьютера')]);
  const phone = await sync(cookie, [{ ...task('a', 1, 'А — с телефона'), base: null }]);
  assert.equal(store.state().tasks[0].title, 'Я — с компьютера');
  assert.deepEqual(phone.data.changes.map(({ record }) => record.title), ['Я — с компьютера']);
  // Одинаковое обратно не отправляется.
  assert.deepEqual((await sync(cookie, [task('a', 1, 'Я — с компьютера')])).data.changes, []);
});

test('фото проигравшей версии сервер просит и хранит, пока версию можно вернуть', async (t) => {
  const { signIn, sync, call, store } = await start(t);
  const cookie = await signIn();
  const files = [{ id: 'lost-photo', name: 'p.jpg', type: 'image/jpeg' }];
  await sync(cookie, [task('a', 10, 'Общая')]);
  await sync(cookie, [{ ...task('a', 30, 'Позже'), base: 10 }]);
  const { data } = await sync(cookie, [{ ...task('a', 20, 'Раньше, с фото', { files }), base: 10 }]);
  assert.equal(data.conflicts.length, 1);
  assert.deepEqual(data.wanted, ['lost-photo']);
  await call('PUT', '/api/files/lost-photo', { cookie, body: Buffer.from('фото'), headers: { 'content-type': 'image/jpeg' } });
  const clean = () => [0, 2000, 4000].forEach((later) => store.cleanFiles(1000, Date.now() + later));
  clean();
  assert.ok(store.file('lost-photo'));
  await call('DELETE', `/api/conflicts/${data.conflicts[0].id}`, { cookie });
  clean();
  assert.equal(store.file('lost-photo'), undefined);
});

test('сервер просит все недостающие фото: чужие не заслоняют свои', async (t) => {
  const { signIn, sync } = await start(t);
  const files = (from, count) => Array.from({ length: count }, (_, index) => ({ id: `f${from + index}`, name: 'p.jpg', type: 'image/jpeg' }));
  const { data } = await sync(await signIn(), Array.from({ length: 10 }, (_, index) => task(`t${index}`, 10, 'x', { files: files(index * 30, 30) })));
  assert.equal(data.wanted.length, 300);
});

test('восстановление: фото новее копии остаётся доступным, закрытый сеанс и старый пароль не возвращаются', async (t) => {
  const one = await start(t);
  const backupDir = join(one.dir, 'backups');
  const [lostPhone, laptop] = [await one.signIn(), await one.signIn()];
  await one.sync(laptop, [task('a', 10, 'До копии')]);
  const { name } = backup(one.store, backupDir);
  const later = [task('b', 20, 'После копии', { files: [{ id: 'p', name: 'p.pdf', type: 'application/pdf' }] })];
  await one.sync(laptop, later);
  await one.call('PUT', '/api/files/p', { cookie: laptop, body: Buffer.from('смета'), headers: { 'content-type': 'application/pdf' } });
  await one.call('POST', '/api/password', { cookie: laptop, body: { current: PASSWORD, next: 'novyi-parol-1' } });
  await one.stop();
  restore(one.dir, backupDir, name);

  const two = await start(t, { dir: one.dir });
  assert.equal((await two.sync(lostPhone)).status, 401);
  assert.equal((await two.login()).status, 401);
  // Файл уже лежит на сервере, хотя в копии базы о нём не было ни слова.
  const { status, data } = await two.sync(laptop, later);
  assert.deepEqual([status, data.wanted], [200, []]);
  const { response } = await two.call('GET', '/api/files/p', { cookie: laptop });
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(await response.text(), 'смета');
});

test('правка поверх записи, которую сервер забыл после восстановления, расхождением не считается', async (t) => {
  const { signIn, sync } = await start(t);
  const cookie = await signIn();
  await sync(cookie, [task('a', 10, 'Из копии')]);
  assert.equal((await sync(cookie, [{ ...task('a', 30, 'Дальше'), base: 20 }])).data.conflicts.length, 0);
});

test('неудачная копия не оставляет обрывков', async (t) => {
  const { store, dir } = await start(t);
  const backupDir = join(dir, 'backups');
  store.db.prepare("INSERT INTO records VALUES ('tasks', 'bad', 1, '{', 1)").run();
  assert.throws(() => backup(store, backupDir));
  assert.deepEqual(fs.readdirSync(backupDir).filter((name) => name.startsWith('rem-planner')), []);
});

test('отметку о работе записать нельзя (нет места) — сервер всё равно работает', async (t) => {
  const dir = folder(t);
  fs.mkdirSync(lockPath(dir));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(__dirname, '../server/index.js')], { env: { ...process.env, DATA_DIR: dir, PORT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  await new Promise((resolve) => {
    child.stdout.on('data', (part) => {
      output += part;
      if (output.includes('"start"')) resolve();
    });
    child.on('exit', resolve);
  });
  assert.match(output, /"event":"lock-failed"/);
  assert.match(output, /"event":"start"/);
});
