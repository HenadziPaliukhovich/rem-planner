'use strict';
const { test, expect } = require('@playwright/test');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const ROOT = join(__dirname, '..');
const PASSWORD = 'pravilnyi-parol';
const LAPTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true };
let port = 41874;

// Настоящий сервер в отдельном процессе и во временной папке.
class Server {
  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'rem-e2e-'));
    this.port = port += 1;
    this.url = `http://localhost:${this.port}/`;
    this.env = { ...process.env, DATA_DIR: this.dir, PORT: String(this.port), REM_PASSWORD: PASSWORD };
    for (const name of ['Анна', 'Павел']) this.cli('user', 'add', name);
  }

  cli(...args) {
    return execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server/cli.js'), ...args], { env: this.env, encoding: 'utf8' });
  }

  async start() {
    this.process = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server/index.js')], { env: this.env, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((resolve) => { this.process.stdout.once('data', resolve); });
  }

  async stop() {
    if (!this.process) return;
    const done = new Promise((resolve) => { this.process.once('exit', resolve); });
    this.process.kill('SIGTERM');
    expect(await done).toBe(0);
    this.process = null;
  }
}

let server;
let contexts;
let errors;
let servers;
test.beforeEach(async () => {
  server = new Server();
  await server.start();
  contexts = [];
  errors = [];
  servers = [];
});
test.afterEach(async () => {
  for (const context of contexts) await context.close();
  for (const one of servers) {
    one.closeAllConnections();
    one.close();
  }
  await server.stop();
  rmSync(server.dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

async function device(browser, options, { init, user } = {}) {
  const context = await browser.newContext({ ...options, locale: 'ru-RU' });
  contexts.push(context);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content.Security/i.test(message.text())) errors.push(message.text()); });
  await page.goto(server.url);
  if (user) await login(page, user);
  return page;
}

const dialog = (page) => page.getByRole('dialog');
const save = (page, name = 'Сохранить') => dialog(page).getByRole('button', { name, exact: true }).click();
const card = (page, text) => page.locator('.card', { hasText: text });
const chip = (page) => page.locator('#sync-chip');
const synced = (page) => expect(chip(page)).toHaveText('Сохранено');
const syncNow = async (page) => {
  await page.evaluate(() => Rem.sync.run());
  await synced(page);
};
const goto = (page, tab) => page.evaluate((hash) => { location.hash = hash; }, tab);

async function login(page, user) {
  await chip(page).click();
  await page.getByLabel('Имя').fill(user);
  await page.getByLabel('Пароль').fill(PASSWORD);
  await save(page, 'Войти');
}

async function addTask(page, title) {
  await page.locator(page.viewportSize().width < 900 ? '#bar-add' : '#add').click();
  await page.locator('#add-quick-task').click();
  await page.getByLabel('Задача *').fill(title);
  await save(page);
}

async function editTask(page, title, field, value) {
  await goto(page, 'stages');
  const block = page.locator('details.stage', { hasText: 'Без этапа' });
  if (!(await block.evaluate((node) => node.open))) await block.locator('summary').click();
  await card(page, title).getByRole('button', { name: 'Изменить' }).click();
  await page.getByLabel(field).fill(value);
  await save(page);
}

const photo = async (page) => ({
  name: 'chek.png', mimeType: 'image/png',
  buffer: Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 1500;
    canvas.getContext('2d').fillRect(0, 0, 900, 900);
    return canvas.toDataURL('image/png').split(',')[1];
  }), 'base64'),
});

const content = (page) => page.evaluate(() => {
  const data = JSON.parse(localStorage.getItem('rem-planner:data'));
  for (const value of Object.values(data)) if (Array.isArray(value)) value.sort((a, b) => (`${a.kind}${a.id}` < `${b.kind}${b.id}` ? -1 : 1));
  return data;
});

test('двое без связи правят проект, потом данные и фото сходятся', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await expect(dialog(anna)).toHaveCount(0);
  await anna.locator('#start-plan').click();
  await anna.getByLabel('Название проекта').fill('Дом');
  await save(anna, 'Создать план');
  await synced(anna);
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  await expect(pavel.locator('#now-stage')).toContainText('Нулевой цикл');

  await anna.context().setOffline(true);
  await pavel.context().setOffline(true);
  await addTask(anna, 'Заказать блоки');
  await expect(chip(anna)).toContainText('Без связи · ждут: 1');
  // На стройке: расход с чеком от главного экрана.
  await pavel.locator('#bar-add').click();
  await pavel.locator('#add-quick-expense').click();
  await pavel.getByLabel('Чек, накладная').setInputFiles(await photo(pavel));
  await expect(pavel.locator('.thumb-edit img')).toBeVisible();
  await pavel.getByLabel('Сумма *').fill('125,40');
  await pavel.getByLabel('За что *').fill('Щебень');
  await save(pavel);
  await expect(chip(pavel)).toContainText('ждут: 1');
  // Данные и очередь переживают закрытие вкладки без сети.
  await pavel.reload();
  await expect(chip(pavel)).toContainText('ждут: 1');

  await pavel.context().setOffline(false);
  await synced(pavel);
  await anna.context().setOffline(false);
  await synced(anna);
  await syncNow(pavel);
  await goto(anna, 'expenses');
  await expect(card(anna, 'Щебень')).toContainText('125,40 BYN');
  await card(anna, 'Щебень').locator('.thumb').click();
  await expect.poll(() => anna.locator('dialog .photo').evaluate((image) => image.naturalWidth)).toBe(1600);
  expect(await content(anna)).toEqual(await content(pavel));
  await save(anna, 'Закрыть');
  // Открытая страница сама показывает чужую правку.
  await addTask(pavel, 'Встретить кран');
  await synced(pavel);
  await syncNow(anna);
  await goto(anna, 'log');
  await expect(anna.locator('main')).toContainText('Встретить кран');
  await expect(anna.locator('main')).toContainText('Павел');
});

test('перезапуск сервера: устройство ждёт и досылает само', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await server.stop();
  await addTask(anna, 'Пока сервер лежал');
  await expect(chip(anna)).toContainText('Без связи · ждут: 1', { timeout: 10000 });
  await server.start();
  await expect(chip(anna)).toHaveText('Сохранено', { timeout: 30000 });
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  await goto(pavel, 'log');
  await expect(pavel.locator('main')).toContainText('Пока сервер лежал');
});

test('загрузка фото оборвалась: запись уже у второго, фото доходит со следующей попытки', async ({ browser }) => {
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  let failures = 0;
  await pavel.route('**/api/files/*', (route) => {
    failures += 1;
    return failures > 1 ? route.continue() : route.abort('connectionreset');
  });
  await pavel.locator('#bar-add').click();
  await pavel.locator('#add-quick-defect').click();
  await pavel.getByLabel('Фото').setInputFiles(await photo(pavel));
  await expect(pavel.locator('.thumb-edit img')).toBeVisible();
  await pavel.getByLabel('Описание *').fill('Трещина');
  await save(pavel);
  await expect(chip(pavel)).toContainText('Без связи');
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await goto(anna, 'defects');
  await expect(card(anna, 'Трещина')).toContainText('Фото пока нет');
  await syncNow(pavel);
  expect(readdirSync(join(server.dir, 'files'))).toHaveLength(1);
  await syncNow(anna);
  await anna.reload();
  await expect.poll(() => card(anna, 'Трещина').locator('img').evaluate((image) => image.naturalWidth)).toBe(240);
});

test('телефон спешит на сутки: побеждает правка, сделанная позже на самом деле', async ({ browser }) => {
  const pavel = await device(browser, PHONE, { user: 'Павел', init: () => {
    const real = Date.now;
    Date.now = () => real() + 86400000;
  } });
  await synced(pavel);
  await addTask(pavel, 'Окна');
  await synced(pavel);
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await goto(pavel, 'data');
  await expect(pavel.locator('main')).toContainText('спешат');

  await pavel.context().setOffline(true);
  await anna.context().setOffline(true);
  await editTask(pavel, 'Окна', 'Исполнитель', 'Раньше');
  await anna.waitForTimeout(50);
  await editTask(anna, 'Окна', 'Исполнитель', 'Позже');
  await anna.context().setOffline(false);
  await synced(anna);
  await pavel.context().setOffline(false);
  await synced(pavel);
  await expect(card(pavel, 'Окна')).toContainText('Позже');

  // Проигравшая правка не пропала: её видно, и её можно вернуть.
  await syncNow(anna);
  await goto(anna, 'home');
  await anna.getByRole('button', { name: /Правили оба: Окна/ }).click();
  await expect(dialog(anna)).toContainText('Исполнитель: Позже → Раньше');
  await save(anna, 'Вернуть вторую версию');
  await expect(dialog(anna)).toHaveCount(0);
  await synced(anna);
  await syncNow(pavel);
  await expect(card(pavel, 'Окна')).toContainText('Раньше');
  expect(await content(anna)).toEqual(await content(pavel));
});

test('часы телефона сбились уже после входа: неотправленная правка получает верное время', async ({ browser }) => {
  const pavel = await device(browser, PHONE, { user: 'Павел', init: () => {
    const real = Date.now;
    Date.now = () => real() + Number(localStorage.getItem('skew') || 0);
  } });
  await synced(pavel);
  await addTask(pavel, 'Окна');
  await synced(pavel);
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await pavel.context().setOffline(true);
  await pavel.evaluate(() => localStorage.setItem('skew', '86400000'));
  await editTask(pavel, 'Окна', 'Исполнитель', 'Раньше');
  await pavel.context().setOffline(false);
  await synced(pavel);
  const updated = await pavel.evaluate(() => Rem.core.app.state.tasks[0].updated);
  expect(Math.abs(updated - Date.now())).toBeLessThan(60000);
  await syncNow(anna);
  await editTask(anna, 'Окна', 'Исполнитель', 'Позже');
  await synced(anna);
  await syncNow(pavel);
  await expect(card(pavel, 'Окна')).toContainText('Позже');
});

test('пока открыта форма, чужая правка другого поля не теряется', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await addTask(anna, 'Двери');
  await synced(anna);
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  await goto(anna, 'stages');
  await anna.locator('#stage-none').click();
  await card(anna, 'Двери').getByRole('button', { name: 'Изменить' }).click();
  await anna.getByLabel('Заметка').fill('Проём 900');
  await editTask(pavel, 'Двери', 'Исполнитель', 'Столяр');
  await synced(pavel);
  await syncNow(anna);
  await save(anna);
  await expect(card(anna, 'Двери')).toContainText('Столяр');
  await expect(card(anna, 'Двери')).toContainText('Проём 900');
});

test('свои данные до входа: объединение, отмена удаления, выход со стиранием', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await addTask(anna, 'Общая задача');
  await synced(anna);
  const pavel = await device(browser, PHONE);
  await addTask(pavel, 'Записано до входа');
  await login(pavel, 'Павел');
  await expect(pavel.getByRole('heading', { name: 'Данные есть и здесь, и на сервере' })).toBeVisible();
  await save(pavel, 'Продолжить');
  await synced(pavel);
  await syncNow(anna);
  for (const page of [anna, pavel]) {
    await goto(page, 'stages');
    await page.locator('#stage-none').click();
    await expect(page.locator('.stage .card')).toHaveCount(2);
  }
  // Удалил, отправил, передумал: запись возвращается у обоих.
  await card(pavel, 'Общая задача').getByRole('button', { name: 'Изменить' }).click();
  await save(pavel, 'Удалить');
  await save(pavel, 'Удалить');
  await synced(pavel);
  await syncNow(anna);
  await expect(card(anna, 'Общая задача')).toHaveCount(0);
  await pavel.locator('#undo').click();
  await synced(pavel);
  await syncNow(anna);
  await expect(card(anna, 'Общая задача')).toBeVisible();

  await goto(pavel, 'data');
  await pavel.locator('#logout').click();
  await pavel.getByLabel('Стереть проект с этого устройства').check();
  await pavel.evaluate(() => localStorage.setItem('rem-planner:data-v1', '{"version":1}'));
  await save(pavel, 'Выйти');
  await goto(pavel, 'home');
  expect(await pavel.evaluate(() => localStorage.getItem('rem-planner:data-v1'))).toBeNull();
  await expect(pavel.locator('#start-plan')).toBeVisible();
  await syncNow(anna);
  await expect(card(anna, 'Общая задача')).toBeVisible();
});

test('сервер восстановлен из старой копии: устройства возвращают то, что было после неё', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await addTask(anna, 'До копии');
  await synced(anna);
  const name = /rem-planner-[\dT-]+\.db/.exec(server.cli('backup'))[0];
  await addTask(anna, 'После копии');
  await synced(anna);
  await server.stop();
  server.cli('restore', name);
  await server.start();
  await syncNow(anna);
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  await goto(pavel, 'log');
  await expect(pavel.locator('main')).toContainText('После копии');
  // Сеанс закрыт на сервере: правки копятся, после входа уходят.
  server.cli('user', 'logout', 'Анна');
  await addTask(anna, 'Без сеанса');
  await expect(chip(anna)).toHaveText('Войдите снова');
  await login(anna, 'Анна');
  await synced(anna);
  await syncNow(pavel);
  await expect(pavel.locator('main')).toContainText('Без сеанса');
});

// Прокси перед сервером, как Tailscale или Caddy: пока сервер лежит, отвечает 502 он сам. page — чем подменить страницу.
async function proxy(t = {}) {
  const front = http.createServer((request, response) => {
    const bad = () => { response.writeHead(502, { 'content-type': 'text/html' }); response.end('Bad Gateway'); };
    if (t.down) {
      bad();
      return;
    }
    const inner = http.request({ port: server.port, path: request.url, method: request.method, headers: { ...request.headers, 'if-none-match': '' } }, async (answer) => {
      const parts = [];
      for await (const part of answer) parts.push(part);
      let body = Buffer.concat(parts);
      const headers = { ...answer.headers };
      if (t.page && request.url === '/' && body.length) body = Buffer.from(t.page(body.toString()));
      delete headers['content-length'];
      response.writeHead(answer.statusCode, headers);
      response.end(body);
    });
    inner.on('error', bad);
    request.pipe(inner);
  });
  await new Promise((resolve) => { front.listen(0, resolve); });
  servers.push(front);
  return `http://localhost:${front.address().port}/`;
}

const controlled = async (page) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
};

test('сервер остановлен, а прокси перед ним отвечает 502: программа открывается и копит правки', async ({ browser }) => {
  const state = {};
  const url = await proxy(state);
  const anna = await device(browser, LAPTOP);
  await anna.goto(url);
  await controlled(anna);
  await login(anna, 'Анна');
  await synced(anna);
  state.down = true;
  await anna.goto(`${url}#stages`);
  await anna.reload();
  await expect(anna.locator('#stage-zero')).toBeVisible();
  await addTask(anna, 'Без сервера');
  await expect(chip(anna)).toContainText('Без связи · ждут: 1');
  state.down = false;
  await syncNow(anna);
});

test('обновление скачалось не целиком: без связи открывается прежняя версия', async ({ browser }) => {
  const state = {};
  const url = await proxy(state);
  const anna = await device(browser, LAPTOP);
  await anna.goto(url);
  await controlled(anna);
  // Страница уже новая, а новый офлайн-набор установиться не успел.
  state.page = (text) => text.replace(/\?v=[\d.]+/g, '?v=99.0.0');
  await anna.reload();
  await expect(anna.locator('script[src="js/app.js?v=99.0.0"]')).toHaveCount(1);
  await expect(anna.locator('#start-plan')).toBeVisible();
  await anna.context().setOffline(true);
  state.down = true;
  await anna.reload();
  await expect(anna.locator('#start-plan')).toBeVisible();
});

test('запись другой вкладки, о которой эта ещё не знает, уходит на сервер', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await anna.evaluate(() => {
    const { state } = Rem.core.app;
    const record = { id: 'other', updated: Date.now(), ...Rem.model.blank('tasks', { title: 'Из другой вкладки' }) };
    Rem.core.saveMeta({ dirty: { 'tasks/other': 0 } });
    localStorage.setItem('rem-planner:data', JSON.stringify({ ...state, tasks: [record] }));
  });
  await syncNow(anna);
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  expect((await content(pavel)).tasks.map(({ title }) => title)).toEqual(['Из другой вкладки']);
});

test('запись правили ещё раз, пока шёл обмен: чужая версия видна как расхождение', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await addTask(anna, 'Окна');
  await synced(anna);
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  const edit = (page, assignee) => page.evaluate((value) => Rem.core.save('tasks', Rem.core.app.state.tasks[0].id, { assignee: value }), assignee);
  await pavel.context().setOffline(true);
  await edit(pavel, 'Павел-1');
  await pavel.waitForTimeout(20);
  await edit(anna, 'Анна');
  await synced(anna);
  let release;
  await pavel.route('**/api/sync', async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => { release = resolve; });
    await route.fulfill({ response });
  }, { times: 1 });
  await pavel.context().setOffline(false);
  await expect.poll(() => Boolean(release)).toBe(true);
  await edit(pavel, 'Павел-2');
  release();
  await synced(pavel);
  const lost = await pavel.evaluate(() => Rem.core.meta().conflicts.map((item) => item.lost.assignee));
  expect(lost.sort()).toEqual(['Анна', 'Павел-1']);
});

test('негодный файл не задерживает остальные', async ({ browser }) => {
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  let count = 0;
  await pavel.route('**/api/files/*', (route) => {
    count += 1;
    return count === 1 ? route.fulfill({ status: 413, json: { error: 'Файл слишком большой' } }) : route.continue();
  });
  await pavel.locator('#bar-add').click();
  await pavel.locator('#add-quick-defect').click();
  const image = await photo(pavel);
  await pavel.getByLabel('Фото').setInputFiles([image, { ...image, name: 'second.png' }]);
  await expect(pavel.locator('.thumb-edit img')).toHaveCount(2);
  await pavel.getByLabel('Описание *').fill('Трещина');
  await save(pavel);
  await expect(chip(pavel)).toContainText('Ошибка обмена');
  expect(readdirSync(join(server.dir, 'files'))).toHaveLength(1);
});

test('вторую версию вернуть нельзя: она не пропадает', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  let removed = 0;
  // Расхождение подставлено на устройстве: обмен с сервером убрал бы его посреди проверки.
  await anna.route('**/api/sync', (route) => route.abort());
  await anna.route('**/api/conflicts/*', (route) => {
    removed += 1;
    return route.fulfill({ json: {} });
  });
  await anna.evaluate(() => {
    const { core, model } = Rem;
    core.change([{ kind: 'tasks', id: 'a', record: { title: 'Арматура' } }, { kind: 'tasks', id: 'b', record: { title: 'Бетон', after: ['a'] } }]);
    const lost = { id: 'b', updated: 1, ...model.blank('tasks', { title: 'Бетон', after: ['a'], status: 'doing' }) };
    core.saveMeta({ conflicts: [{ id: 1, at: Date.now(), by: 'Павел', kind: 'tasks', record: 'b', lost, kept: null }] });
    core.app.render();
  });
  await anna.getByRole('button', { name: /Правили оба: Бетон/ }).click();
  await save(anna, 'Вернуть вторую версию');
  await expect(dialog(anna)).toContainText('Сначала завершите: Арматура');
  expect(removed).toBe(0);
});

test('двое покупают один материал: обе покупки складываются', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await anna.evaluate(() => Rem.core.change([{ kind: 'materials', id: 'm1', record: { title: 'Блоки', qty: 200, price: 5 } }]));
  await syncNow(anna);
  const pavel = await device(browser, PHONE, { user: 'Павел' });
  await synced(pavel);
  const buy = async (page, count) => {
    await page.locator('#field-qty').fill(count);
    await save(page, 'Записать покупку');
  };
  for (const page of [anna, pavel]) {
    await goto(page, 'materials');
    await page.locator('#buy-m1').click();
  }
  await buy(anna, '40');
  await syncNow(anna);
  await syncNow(pavel);
  await buy(pavel, '60');
  await syncNow(pavel);
  await syncNow(anna);
  await expect(card(anna, 'Блоки')).toContainText('200 / 100 / 0 шт.');
});

test('раздел «Данные» сам показывает, что сеанс закрыт', async ({ browser }) => {
  const anna = await device(browser, LAPTOP, { user: 'Анна' });
  await synced(anna);
  await goto(anna, 'data');
  await expect(anna.locator('#sync-now')).toBeVisible();
  server.cli('user', 'logout', 'Анна');
  await anna.locator('#sync-now').click();
  await expect(anna.locator('main')).toContainText('Сеанс закончился');
  await expect(anna.locator('#login')).toBeVisible();
});
