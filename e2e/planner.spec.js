'use strict';
const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { volume } = require('./volume.js');

const pad = (number) => String(number).padStart(2, '0');
function day(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Красный прямоугольник как «фото с телефона».
async function photo(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1200;
    const context = canvas.getContext('2d');
    context.fillStyle = '#c00';
    context.fillRect(0, 0, 2400, 1200);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'chek.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

const save = (page, name = 'Сохранить') => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
const open = (page, tab) => page.goto(`./#${tab}`);
const isPhone = () => test.info().project.name === 'phone';
// Быстрая запись доступна с любого экрана: на телефоне внизу, на компьютере вверху.
async function quick(page, kind) {
  await page.locator(isPhone() ? '#bar-add' : '#add').click();
  await page.locator(`#add-quick-${kind}`).click();
}
const card = (page, text) => page.locator('.card', { hasText: text });

async function exportFile(page) {
  await open(page, 'data');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-full').click()]);
  await expect(page.locator('#notice')).toContainText('Копия сохранена');
  return download.path();
}

async function importFile(page, path, mode) {
  await page.locator('#import-file').setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: readFileSync(path) });
  await page.locator(`#mode-${mode}`).check();
  await save(page, 'Импортировать');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

let problems;
function watch(page) {
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
}

test.beforeEach(async ({ page }) => {
  problems = [];
  watch(page);
  await page.goto('./');
});

test.afterEach(() => {
  expect(problems).toEqual([]);
});

test('путь стройки: этап, задачи, бюджет, расход с чеком, сводка, закрытие этапа', async ({ page }) => {
  await open(page, 'stages');
  await page.locator('#stage-foundation').click();
  await page.locator('#edit-stages-foundation').click();
  await page.getByLabel('Начало по плану').fill(day(-10));
  await page.getByLabel('Окончание по плану').fill(day(10));
  await save(page);

  // Вторая задача ждёт первую.
  await page.locator('#add-task-foundation').click();
  await page.getByLabel('Задача *').fill('Связать арматуру');
  await page.getByLabel('Срок').fill(day(-1));
  await save(page);
  await page.locator('#add-task-foundation').click();
  await page.getByLabel('Задача *').fill('Залить бетон');
  await page.getByLabel('Срок').fill(day(3));
  await page.getByRole('checkbox', { name: 'Связать арматуру' }).check();
  await save(page);
  await page.getByLabel('Статус: Залить бетон').selectOption('done');
  await expect(page.locator('#notice')).toContainText('Сначала завершите: Связать арматуру');
  await expect(page.getByLabel('Статус: Залить бетон')).toHaveValue('todo');

  // Бюджет и расход с фото чека.
  await open(page, 'budget');
  await page.locator('#add-budget').click();
  await page.getByLabel('Статья *').fill('Бетон на фундамент');
  await page.getByLabel('Этап').selectOption('foundation');
  await page.getByLabel('План').fill('5 000');
  await save(page);
  await page.getByRole('button', { name: 'Записать расход' }).click();
  await page.getByLabel('Сумма *').fill('1200,50');
  await page.getByLabel('Чек, накладная').setInputFiles(await photo(page));
  await expect(page.locator('.thumb-edit img')).toBeVisible();
  await save(page);
  await expect(card(page, 'Бетон на фундамент')).toContainText('1 200,50 BYN');
  await expect(page.locator('#forecast')).toContainText('5 000,00 BYN');

  // Сводка видит просрочку и деньги; данные и фото переживают перезагрузку.
  await open(page, 'home');
  await page.reload();
  await expect(page.locator('#tile-money')).toContainText('1 200,50 BYN');
  await expect(page.getByRole('heading', { name: 'Просрочено: 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Связать арматуру' }).click();
  await expect(page.getByLabel('Статус: Связать арматуру')).toBeVisible();
  await open(page, 'expenses');
  await page.locator('.card .thumb').click();
  await expect.poll(() => page.locator('dialog .photo').evaluate((image) => image.naturalWidth)).toBe(1600);
  await save(page, 'Закрыть');

  // Этап не закрывается, пока не проверены скрытые работы.
  await open(page, 'stages');
  await page.getByLabel('Статус: Связать арматуру').selectOption('done');
  await page.getByLabel('Статус: Залить бетон').selectOption('done');
  await page.locator('#close-foundation').click();
  await expect(page.getByRole('dialog')).toContainText('не проверены скрытые работы: 1');
  await save(page, 'Закрыть');
  await open(page, 'checks');
  await page.locator('#edit-checks-rebar').click();
  await save(page);
  await open(page, 'stages');
  await page.locator('#close-foundation').click();
  await expect(page.locator('#stage-foundation')).toContainText('закрыт');
});

test('наряд, материал и платёж сходятся в журнале расходов', async ({ page }) => {
  await open(page, 'contacts');
  await page.locator('#add-contacts').click();
  await page.getByLabel('Имя или название *').fill('Бригада каменщиков');
  await expect(page.getByLabel('Расстояние до участка, км')).toBeHidden();
  await save(page);
  await open(page, 'orders');
  await page.locator('#order-template').selectOption({ label: 'Кладка стен' });
  await page.getByLabel('Исполнитель').selectOption({ label: 'Бригада каменщиков' });
  await page.getByLabel('Объём').fill('10');
  await page.getByLabel('Расценка за единицу').fill('100');
  await save(page);
  await page.getByRole('button', { name: 'Оплата' }).click();
  await page.getByLabel('Сумма *').fill('400');
  await save(page);
  await expect(card(page, 'Кладка стен')).toContainText('Осталось оплатить: 600,00 BYN');

  await open(page, 'calc');
  await page.getByLabel('Площадь за вычетом проёмов, м²').fill('12');
  await expect(page.locator('#calc-result')).toContainText('Блоков: 105 шт.');
  await page.getByRole('button', { name: 'В материалы' }).click();
  await page.getByLabel('Цена за единицу').fill('10');
  await save(page);
  await open(page, 'payments');
  await expect(page.locator('main')).toContainText('1 050,00 BYN');
  await open(page, 'materials');
  await page.getByRole('button', { name: 'Купить' }).click();
  await save(page, 'Записать покупку');
  await expect(card(page, 'Блоки')).toContainText('105 / 105 / 0 шт.');
  await open(page, 'payments');
  await expect(page.locator('main')).toContainText('Платежей пока нет');

  await page.locator('#add-payments').click();
  await page.getByLabel('За что *').fill('Кран');
  await page.getByLabel('Сумма *').fill('300');
  await save(page);
  await page.getByRole('button', { name: 'Оплачено' }).click();
  await save(page, 'Записать оплату');
  await open(page, 'expenses');
  await expect(page.locator('main')).toContainText('Записей: 3. Всего: 1 750,00 BYN');
});

test('два устройства: копия, правки с обеих сторон, объединение и совпадение данных', async ({ page, browser }) => {
  await open(page, 'diary');
  await page.locator('#add-diary').click();
  await page.getByLabel('Что происходило *').fill('Привезли блоки');
  await page.getByLabel('Фото').setInputFiles(await photo(page));
  await expect(page.locator('.thumb-edit img')).toBeVisible();
  await save(page);
  await open(page, 'defects');
  await page.locator('#add-defects').click();
  await page.getByLabel('Описание *').fill('Скол блока');
  await save(page);

  const context = await browser.newContext(test.info().project.use);
  const second = await context.newPage();
  watch(second);
  await second.goto(new URL('./', page.url()).href);
  await importFile(second, await exportFile(page), 'merge');

  // Первый удаляет дефект и добавляет решение, второй меняет запись дневника.
  await open(page, 'defects');
  await card(page, 'Скол блока').getByRole('button', { name: 'Изменить' }).click();
  await save(page, 'Удалить');
  await save(page, 'Удалить');
  await open(page, 'decisions');
  await page.locator('#add-decisions').click();
  await page.getByLabel('Что решили *').fill('Газобетон D500');
  await save(page);
  await second.goto(new URL('./#diary', page.url()).href);
  await second.locator('.card .thumb').click();
  await expect.poll(() => second.locator('dialog .photo').evaluate((image) => image.naturalWidth)).toBe(1600);
  await save(second, 'Закрыть');
  await second.getByRole('button', { name: 'Изменить' }).click();
  await second.getByLabel('Погода').fill('Солнечно');
  await save(second);

  await importFile(second, await exportFile(page), 'merge');
  await importFile(page, await exportFile(second), 'merge');
  for (const one of [page, second]) {
    await one.goto(new URL('./#diary', page.url()).href);
    await expect(card(one, 'Привезли блоки')).toContainText('Солнечно');
    await one.goto(new URL('./#defects', page.url()).href);
    await expect(one.locator('main')).toContainText('Дефектов пока нет');
    await one.goto(new URL('./#decisions', page.url()).href);
    await expect(card(one, 'Газобетон D500')).toBeVisible();
  }
  const content = (one) => one.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('rem-planner:data'));
    for (const value of Object.values(data)) if (Array.isArray(value)) value.sort((a, b) => (a.id < b.id ? -1 : 1));
    return data;
  });
  expect(await content(page)).toEqual(await content(second));
  await context.close();
});

test('данные первой версии открываются и сохраняются', async ({ page }) => {
  const old = {
    version: 1,
    tasks: [{ id: 't1', title: 'Разметка', stageId: 'zero', assignee: 'Я', due: '2030-05-01', status: 'done' }],
    checks: [{ id: 'rebar', date: '2030-05-02', note: 'Шаг проверен' }],
    budget: [{ id: 'b1', title: 'Щебень', stageId: 'zero', plan: 100, actual: 150, currency: 'USD' }],
    defects: [], decisions: [],
  };
  await page.evaluate((data) => localStorage.setItem('rem-planner:data', JSON.stringify(data)), old);
  await open(page, 'budget');
  await page.reload();
  await expect(card(page, 'Щебень')).toContainText('150,00 USD');
  await open(page, 'stages');
  await page.locator('#stage-zero').click();
  await page.getByLabel('Статус: Разметка').selectOption('doing');
  const [now, copy] = await page.evaluate(() => ['data', 'data-v1'].map((key) => JSON.parse(localStorage.getItem(`rem-planner:${key}`))));
  expect(now.version).toBe(2);
  expect(now.checks[0].note).toBe('Шаг проверен');
  expect(copy).toEqual(old);
});

test('клавиатура: план двигается стрелками, поиск находит, Esc закрывает окно', async ({ page }) => {
  await open(page, 'plan');
  await page.locator('#add-plan-room').click();
  await page.getByLabel('Помещение *').fill('Кухня');
  await page.getByLabel('Длина, м (по горизонтали)').fill('4');
  await page.getByLabel('Ширина, м (по вертикали)').fill('3,5');
  await page.keyboard.press('Enter');
  const room = page.getByRole('button', { name: /^Кухня/ });
  await expect(room).toContainText('14 м²');
  await room.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(room).toBeFocused();
  await expect(room).toHaveAttribute('transform', 'translate(1 0.1)');
  await page.locator('#plan-moving').check();
  const box = await room.boundingBox();
  const meter = (await room.locator('rect').boundingBox()).width / 4.12;
  await page.mouse.move(box.x + 30, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 30 + meter * 2, box.y + 30 + meter, { steps: 5 });
  await page.mouse.up();
  await expect(room).toHaveAttribute('transform', 'translate(3 1.1)');
  await room.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('#search').fill('кух');
  await page.getByRole('main').getByRole('button', { name: 'Кухня' }).click();
  await expect(page).toHaveURL(/#rooms\/rooms\//);
  await expect(card(page, 'Кухня')).toBeFocused();
});

test('офлайн: страница открывается без сети', async ({ page, context }) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await quick(page, 'expense');
  await page.getByLabel('За что *').fill('Песок');
  await page.getByLabel('Сумма *').fill('50');
  await save(page);
  await expect(page.locator('#tile-money')).toContainText('50,00 BYN');
  // В адресе открыт раздел: перезагрузка на нём тоже работает.
  await open(page, 'expenses');
  await page.reload();
  await expect(card(page, 'Песок')).toBeVisible();
  await context.setOffline(false);
});

test('ни один раздел не шире экрана, в печати есть все разделы', async ({ page }) => {
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = 'yes'; }; });
  const tabs = ['home', 'stages', 'timeline', 'checks', 'lists', 'budget', 'expenses', 'payments', 'materials', 'calc', 'contacts',
    'orders', 'documents', 'defects', 'risks', 'decisions', 'diary', 'report', 'rooms', 'plan', 'data', 'log'];
  await page.evaluate(() => {
    const { core, seeds } = Rem;
    const seed = (kind, items) => items.map(({ id, ...record }) => ({ kind, id, record }));
    core.change([
      ...seed('documents', seeds.documents), ...seed('risks', seeds.risks), ...seed('lists', seeds.lists), ...seed('criteria', seeds.criteria),
      ...Rem.model.STAGES.map(({ id }, index) => ({ kind: 'stages', id, record: { start: `2030-${String(index + 1).padStart(2, '0')}-01`, end: `2030-${String(index + 1).padStart(2, '0')}-28` } })),
      { kind: 'expenses', id: 'e1', record: { title: 'Оченьдлинноесловобезпробелов'.repeat(4), date: '2030-01-05', amount: 123456789.12, stageId: 'zero' } },
      { kind: 'expenses', id: 'e2', record: { title: 'Доставка', date: '2030-04-05', amount: 100, currency: 'USD' } },
      { kind: 'payments', id: 'p1', record: { title: 'Кран', due: '2030-05-05', amount: 1000.5 } },
      { kind: 'rooms', id: 'r1', record: { title: 'Кухня', w: 4, h: 3 } },
    ]);
  });
  for (const tab of tabs) {
    await open(page, tab);
    await expect(page.locator(`section#${tab}`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), tab).toBeLessThanOrEqual(0);
  }
  await open(page, 'home');
  if (isPhone()) {
    await page.locator('#bar-more').click();
    await page.locator('#menu-print').click();
  } else await page.locator('#print').click();
  await expect(page.locator('body')).toHaveAttribute('data-printed', 'yes');
  await page.emulateMedia({ media: 'print' });
  for (const id of ['stages', 'budget', 'documents', 'plan']) await expect(page.locator(`section#${id}`)).toBeVisible();
  await expect(page.locator('#tabs')).toBeHidden();
});

test('первый запуск: типовой план с датами, задачами и документами', async ({ page }) => {
  await page.locator('#start-plan').click();
  await page.getByLabel('Название проекта').fill('Дом у леса');
  await expect(page.getByRole('dialog')).toContainText('Ориентировочное окончание');
  await save(page, 'Создать план');
  await expect(page.locator('#now-stage')).toContainText('Нулевой цикл');
  await expect(page.locator('#tile-tasks')).toContainText('0 из');
  await open(page, 'timeline');
  await expect(page.locator('#gantt-foundation')).toBeVisible();
  await expect(page.locator('#gantt-basement')).toHaveCount(0);
  await open(page, 'documents');
  await expect(page.locator('main')).toContainText('Получено: 0 из 10');
});

test('телефон закрыл вкладку во время записи: черновик предлагается продолжить', async ({ page }) => {
  await quick(page, 'expense');
  await page.getByLabel('Сумма *').fill('77,5');
  await page.getByLabel('За что *').fill('Гвозди');
  await page.reload();
  await page.locator('#draft-continue').click();
  await expect(page.getByLabel('Сумма *')).toHaveValue('77,5');
  await save(page);
  await expect(page.locator('#tile-money')).toContainText('77,50 BYN');
  await expect(page.locator('#draft-continue')).toHaveCount(0);
});

test('нет места: ввод не пропадает, причина видна; старая копия напоминает о себе', async ({ page }) => {
  await page.evaluate(() => Rem.core.change(Array.from({ length: 6 }, (_, index) => ({ kind: 'tasks', id: `t${index}`, record: { title: 'Задача' } }))));
  await expect(page.locator('#backup-warning')).toContainText('Копии ещё нет');
  await exportFile(page);
  await open(page, 'home');
  await expect(page.locator('#backup-warning')).toHaveCount(0);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'rem-planner:data') throw new DOMException('full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await quick(page, 'task');
  await page.getByLabel('Задача *').fill('Не влезает');
  await save(page);
  await expect(page.getByRole('alert')).toContainText('нет места');
  await expect(page.getByLabel('Задача *')).toHaveValue('Не влезает');
});

test('большой проект: 300 задач и 1500 расходов открываются быстро, списки идут частями', async ({ page }) => {
  await page.evaluate((text) => localStorage.setItem('rem-planner:data', text), JSON.stringify(volume({ photos: 0 })));
  await page.reload();
  for (const tab of ['home', 'stages', 'timeline', 'budget', 'expenses', 'contacts', 'diary', 'log']) {
    const time = await page.evaluate(async (hash) => {
      const started = performance.now();
      location.hash = hash;
      await new Promise((resolve) => { setTimeout(resolve); });
      await new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve)); });
      return performance.now() - started;
    }, tab);
    expect(time, tab).toBeLessThan(1500);
  }
  await open(page, 'expenses');
  await expect(page.locator('.card')).toHaveCount(40);
  await page.locator('#more-expenses').click();
  await expect(page.locator('.card')).toHaveCount(120);
  // Поиск находит и открывает запись, до которой ещё не долистали.
  await page.goto('./#expenses/expenses/e3');
  await expect(page.locator('#card-expenses-e3')).toBeFocused();
});

test('замороженная вкладка не затирает записанное в другой', async ({ page, context }) => {
  const other = await context.newPage();
  watch(other);
  // Событие о чужой записи до этой вкладки не доходит.
  await other.addInitScript(() => window.addEventListener('storage', (event) => event.stopImmediatePropagation(), true));
  await other.goto(page.url());
  await quick(page, 'expense');
  await page.getByLabel('За что *').fill('Песок');
  await page.getByLabel('Сумма *').fill('50');
  await save(page);
  await quick(other, 'expense');
  await other.getByLabel('За что *').fill('Щебень');
  await other.getByLabel('Сумма *').fill('70');
  await save(other);
  await expect(other.locator('#tile-money')).toContainText('120,00 BYN');
  await page.reload();
  await expect(page.locator('#tile-money')).toContainText('120,00 BYN');
  // Запись, которую эта версия программы не понимает, она не трогает.
  await page.evaluate(() => localStorage.setItem('rem-planner:data', '{"version":3}'));
  await quick(other, 'task');
  await other.getByLabel('Задача *').fill('Поверх');
  await save(other);
  await expect(other.getByRole('alert')).toContainText('не читаются');
  expect(await page.evaluate(() => localStorage.getItem('rem-planner:data'))).toBe('{"version":3}');
});

test('фото из черновика не удаляется, даже если к нему вернулись через два дня', async ({ page }) => {
  await quick(page, 'expense');
  await page.getByLabel('Сумма *').fill('77,5');
  await page.getByLabel('За что *').fill('Гвозди');
  await page.getByLabel('Чек, накладная').setInputFiles(await photo(page));
  await expect(page.locator('.thumb-edit img')).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => {
    indexedDB.open('rem-planner').onsuccess = ({ target }) => {
      const transaction = target.result.transaction('files', 'readwrite');
      transaction.oncomplete = resolve;
      transaction.objectStore('files').openCursor().onsuccess = ({ target: { result: cursor } }) => {
        if (cursor) cursor.update({ ...cursor.value, added: cursor.value.added - 2 * 86400000 });
      };
    };
  }));
  await page.reload();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => Rem.files.ids())).toHaveLength(1);
  await page.locator('#draft-continue').click();
  await save(page);
  await open(page, 'expenses');
  await expect(page.locator('.card .thumb img')).toBeVisible();
});

test('правка записи: выбранный контакт остаётся после смены его типа, пустой файл отклоняется', async ({ page }) => {
  await page.evaluate(() => {
    Rem.core.change([{ kind: 'contacts', id: 'c1', record: { title: 'База', type: 'supplier' } }, { kind: 'materials', id: 'm1', record: { title: 'Песок', contactId: 'c1' } }]);
    Rem.core.change([{ kind: 'contacts', id: 'c1', record: { type: 'worker' } }]);
  });
  await open(page, 'materials');
  await page.locator('#edit-materials-m1').click();
  await page.getByLabel('Заметка').fill('Мытый');
  await page.locator('#field-files').setInputFiles({ name: 'chek.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
  await expect(page.getByRole('dialog')).toContainText('файл пустой');
  await save(page);
  await expect(card(page, 'Песок')).toContainText('Поставщик: База');
});

test('запись изменений: возврат новее удаления, отмена не трогает позднюю правку, негодное значение не сохраняется', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { core } = Rem;
    const find = (id) => core.app.state.tasks.find((item) => item.id === id);
    core.change([{ kind: 'tasks', id: 'a', record: { title: 'Окна' } }]);
    // Удаление пришло с устройства, часы которого немного спешат.
    const later = Date.now() + 20000;
    core.commit({ ...core.app.state, tasks: [], deleted: [{ kind: 'tasks', id: 'a', updated: later }] }, { remote: true });
    core.change([{ kind: 'tasks', id: 'a', record: { title: 'Окна' } }]);
    const newer = find('a').updated > later;

    const previous = core.app.state;
    core.change([{ kind: 'tasks', id: 'a', remove: true }]);
    const undo = core.undoButton(previous);
    core.change([{ kind: 'tasks', id: 'a', record: { title: 'Окна, 5 шт.' } }]);
    undo.click();
    const title = find('a').title;

    let error = '';
    try {
      core.change([{ kind: 'tasks', id: 'a', record: { due: '10000-01-01' } }]);
    } catch (problem) {
      error = problem.message;
    }
    return { newer, title, error, due: find('a').due };
  });
  expect(result).toEqual({ newer: true, title: 'Окна, 5 шт.', error: 'Срок: Неверная дата.', due: '' });
});

test('форма с введённым не закрывается без вопроса: второй Esc, закрытая камера', async ({ page }) => {
  let asked = 0;
  page.on('dialog', (question) => {
    asked += 1;
    question.dismiss();
  });
  await quick(page, 'expense');
  // Камеру закрыли без снимка: событие cancel приходит от поля файла и всплывает.
  const refuse = () => page.locator('#field-files').evaluate((input) => input.dispatchEvent(new Event('cancel', { bubbles: true })));
  await refuse();
  await expect(page.getByLabel('Сумма *')).toBeVisible();
  await page.getByLabel('За что *').pressSequentially('Гвозди');
  await refuse();
  expect(asked).toBe(0);
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Escape');
    await expect.poll(() => asked).toBe(index + 1);
  }
  await expect(page.getByLabel('За что *')).toHaveValue('Гвозди');
  page.removeAllListeners('dialog');
  page.on('dialog', (question) => question.accept());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#draft-continue')).toHaveCount(0);
});

test('год из двух цифр не принимается', async ({ page }) => {
  await page.locator('#start-plan').click();
  await page.locator('#plan-start').fill('0026-03-01');
  await save(page, 'Создать план');
  await expect(page.getByRole('alert')).toContainText('Укажите дату начала');
  await save(page, 'Отмена');
  await quick(page, 'expense');
  await page.getByLabel('За что *').fill('Гвозди');
  await page.getByLabel('Сумма *').fill('5');
  await page.getByLabel('Дата *').fill('0026-12-12');
  await save(page);
  await expect(page.locator('#error-date')).toContainText('Неверная дата');
  await page.getByLabel('Дата *').fill('2026-12-12');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('отмена замены возвращает записи, которых не было в файле, и историю', async ({ page }) => {
  await page.evaluate(() => Rem.core.change([{ kind: 'tasks', id: 'theirs', record: { title: 'Чужая' } }]));
  const file = await exportFile(page);
  await page.evaluate(() => {
    localStorage.clear();
    location.reload();
  });
  await page.waitForFunction(() => window.Rem?.core?.app.state.tasks.length === 0);
  await page.evaluate(() => {
    Rem.core.change([{ kind: 'contacts', id: 'mine', record: { title: 'Мой прораб' } }, { kind: 'stages', id: 'roof', record: { note: 'Металл' } },
      { kind: 'tasks', id: 'gone', record: { title: 'Лишняя' } }]);
    Rem.core.change([{ kind: 'tasks', id: 'gone', remove: true }]);
  });
  const content = () => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('rem-planner:data'));
    for (const value of Object.values(data)) if (Array.isArray(value)) value.sort((a, b) => (a.id < b.id ? -1 : 1));
    return data;
  });
  const before = await content();
  await importFile(page, file, 'replace');
  expect((await content()).contacts).toEqual([]);
  await page.locator('#undo').click();
  await expect(page.locator('#notice')).toContainText('Отменено');
  expect(await content()).toEqual(before);
});

test('наряд вернули из «Принят» в работу: даты приёмки больше нет', async ({ page }) => {
  await page.evaluate(() => Rem.core.change([{ kind: 'orders', id: 'o1', record: { title: 'Кладка' } }]));
  await open(page, 'orders');
  await page.getByLabel('Статус: Кладка').selectOption('accepted');
  await expect(card(page, 'Кладка')).toContainText('Принят:');
  await page.getByLabel('Статус: Кладка').selectOption('doing');
  await expect(card(page, 'Кладка')).not.toContainText('Принят:');
  await open(page, 'report');
  await expect(page.locator('main')).not.toContainText('Принят наряд');
});

test('печать всего проекта не зависит от отбора, открытого этажа и слоёв', async ({ page }) => {
  await page.evaluate(() => {
    window.print = () => { document.body.dataset.printed = 'yes'; };
    Rem.core.change([
      { kind: 'expenses', id: 'e1', record: { title: 'Блоки', date: day(), amount: 5 } },
      { kind: 'expenses', id: 'e2', record: { title: 'Кладка', date: day(), amount: 7, category: 'works' } },
      { kind: 'rooms', id: 'r1', record: { title: 'Кухня', w: 4, h: 3 } }, { kind: 'rooms', id: 'r2', record: { title: 'Спальня', floor: '2', w: 4, h: 3 } },
      { kind: 'marks', id: 'k1', record: { type: 'window', title: 'Окно на юг', w: 1 } },
    ]);
    function day() { return Rem.core.today(); }
  });
  await open(page, 'plan');
  await page.locator('#layer-openings').uncheck();
  await open(page, 'expenses');
  await page.locator('#filter-expenses-category').selectOption('works');
  await expect(page.locator('.card')).toHaveCount(1);
  if (isPhone()) {
    await page.locator('#bar-more').click();
    await page.locator('#menu-print').click();
  } else await page.locator('#print').click();
  await page.locator('#print-all').check();
  await save(page, 'Печать');
  await expect(page.locator('body')).toHaveAttribute('data-printed', 'yes');
  await expect(page.locator('section#expenses .card')).toHaveCount(2);
  await expect(page.locator('section#plan svg.plan')).toHaveCount(2);
  for (const text of ['Кухня', 'Спальня', 'Окно на юг']) await expect(page.locator('section#plan')).toContainText(text);
});

test('поиск по сумме с копейками, длинное имя контакта не растягивает страницу', async ({ page }) => {
  await page.evaluate(() => Rem.core.change([{ kind: 'contacts', id: 'c1', record: { title: 'Общество с ограниченной ответственностью '.repeat(4) } },
    { kind: 'expenses', id: 'e1', record: { title: 'Блоки', date: Rem.core.today(), amount: 1200.5, contactId: 'c1' } }]));
  await open(page, 'expenses');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const query of ['1200,50', '1 200,50', '1200,5']) {
    await page.locator('#search').fill(query);
    await expect(page.locator('main')).toContainText('Найдено: 1');
  }
});
