// Недельный отчёт, история изменений, копии и обмен между устройствами.
(function (root) {
  'use strict';

  const { el, button, iconButton, select, openDialog, confirmDialog, fileButton, download } = root.Rem.ui;
  const calc = root.Rem.calc;
  const files = root.Rem.files;
  const { CURRENCIES, KINDS, KIND_TITLES, emptyState, parseState } = root.Rem.model;
  const { merge } = root.Rem.merge;
  const core = root.Rem.core;
  const sync = root.Rem.sync;
  const { app, today, showDate, showSum, showSums, stageTitle, optionTitle, empty, row } = core;

  // --- Отчёт за неделю ---

  const monday = (iso) => calc.addDays(iso, -((calc.dayNumber(iso) + 3) % 7));

  function renderReport() {
    const { state } = app;
    const from = app.filters.week ||= monday(today());
    const to = calc.addDays(from, 6);
    const nextTo = calc.addDays(from, 13);
    const inWeek = (date) => date >= from && date <= to;
    const move = (days) => () => {
      app.filters.week = calc.addDays(from, days);
      app.render();
    };
    const list = (title, items) => [el('h3', {}, title), items.length ? el('ul', {}, ...items.map((item) => el('li', {}, item))) : empty('Нет.')];
    const spent = state.expenses.filter((item) => inWeek(item.date)).sort(core.byDate('date'));
    const diary = state.diary.filter((item) => inWeek(item.date)).sort(core.byDate('date'));
    const photos = [...diary, ...state.tasks.filter((task) => inWeek(task.doneOn)), ...state.checks.filter((check) => inWeek(check.date))].flatMap((item) => item.files)
      .filter((file) => file.type !== 'application/pdf');
    const name = state.settings[0].title;
    return [
      el('div', { class: 'actions toolbar no-print' }, button('← Неделя', move(-7), { id: 'week-back' }), button('Неделя →', move(7), { id: 'week-next' }),
        button('Печать или PDF', () => app.print(false), { id: 'print-report', class: 'primary' })),
      el('p', {}, el('b', {}, `${name ? `${name}. ` : ''}Неделя ${showDate(from)} — ${showDate(to)}`)),
      el('p', {}, `Готовность дома на сегодня: ${calc.projectPercent(state)}%.`),
      ...list('Выполнено', [
        ...state.stages.filter((stage) => inWeek(stage.closed)).map((stage) => `Закрыт этап «${stageTitle(stage.id)}»`),
        ...state.tasks.filter((task) => inWeek(task.doneOn)).map((task) => `${task.title} (${stageTitle(task.stageId)})`),
        ...state.checks.filter((check) => inWeek(check.date)).map((check) => `Проверено: ${check.title}`),
        ...state.orders.filter((order) => inWeek(order.accepted)).map((order) => `Принят наряд: ${order.title}`)]),
      ...list('В работе и в плане на следующую неделю', state.tasks.filter((task) => task.status === 'doing'
        || (task.status === 'todo' && ((task.due && task.due <= nextTo) || (task.start && task.start <= nextTo))))
        .map((task) => `${task.title}${task.due ? ` — до ${showDate(task.due)}` : ''}${task.assignee ? `, ${task.assignee}` : ''}`)),
      ...list(`Расходы за неделю: ${showSums(calc.sumByCurrency(spent, CURRENCIES))}`, spent.map((item) => `${showDate(item.date)} · ${item.title} — ${showSum(item)}`)),
      ...list('Дневник', diary.map((item) => `${showDate(item.date)}${item.weather ? ` (${item.weather})` : ''}: ${item.title}`)),
      ...list('Дефекты, найденные за неделю', state.defects.filter((defect) => inWeek(defect.date))
        .map((defect) => `${defect.title} — ${optionTitle('defects', 'status', defect.status).toLowerCase()}`)),
      photos.length ? el('h3', {}, 'Фото') : null,
      photos.length ? el('div', { class: 'thumbs' }, ...photos.map((file) => fileButton(file, 'report'))) : null,
    ];
  }

  // --- История ---

  const showTime = (updated) => new Date(updated).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

  const entries = (list, withTitle = true) => el('ul', { class: 'events log' }, ...list.map((entry) => el('li', {},
    el('span', { class: 'event-date' }, [showTime(entry.updated), entry.by].filter(Boolean).join(' · ')),
    withTitle ? el('b', {}, `${KIND_TITLES[entry.kind] || entry.kind}: ${entry.title}`) : null,
    el('span', {}, optionTitle('log', 'action', entry.action)),
    entry.text ? el('span', { class: 'log-text' }, entry.text) : null,
    entry.reason ? el('span', {}, `Причина: ${entry.reason}`) : null)));

  let logShown = 100;
  function renderLog() {
    const list = [...app.state.log].reverse();
    return [list.length ? empty('Кто, что и когда изменил: последние 3000 изменений со всех устройств.') : core.blankState('data', 'Изменений пока нет', 'Здесь будет видно, кто, что и когда поправил.'),
      list.length ? entries(list.slice(0, logShown)) : null,
      list.length > logShown ? button('Показать ещё', () => {
        logShown += 200;
        app.render();
      }, { id: 'log-more', class: 'wide-button' }) : null];
  }

  // --- Копии и обмен ---

  async function exportProject(withFiles) {
    core.notify('Готовлю копию…');
    try {
      const { blob, missing } = await files.pack(app.state, withFiles);
      download(blob, `rem-planner-${today()}${withFiles ? '' : '-без-фото'}.json`);
      if (withFiles) core.deviceSet(core.EXPORT_KEY, today());
      app.render();
      core.notify(missing ? `Копия сохранена, но файлов нет на этом устройстве: ${missing}.` : 'Копия сохранена.');
      return true;
    } catch (error) {
      core.notify(`Копия не сохранена: ${error.message}`, true);
      return false;
    }
  }

  const names = (list) => (list.length ? el('details', {}, el('summary', {}, `${list.length}`),
    el('ul', {}, ...list.slice(0, 100).map(({ kind, title }) => el('li', {}, `${KIND_TITLES[kind]}: ${title}`)))) : '0');

  async function importFile(file) {
    let next;
    let attached;
    core.notify('Читаю копию…');
    try {
      const text = await file.text();
      next = parseState(text);
      attached = files.unpack(text);
    } catch (error) {
      core.notify(`Файл не импортирован: ${error.message}. Текущие данные не изменены.`, true);
      return;
    }
    core.notify('');
    const locked = app.loadError !== '';
    // Замена не разошлась бы по другим устройствам: сервер вернул бы прежние записи.
    const shared = Boolean(core.meta().epoch);
    const { report } = merge(app.state, next);
    const total = KINDS.filter((kind) => kind !== 'log').map((kind) => [kind, next[kind].filter((record) => record.updated > 0).length])
      .filter(([, count]) => count).map(([kind, count]) => `${KIND_TITLES[kind].toLowerCase()} — ${count}`).join(', ');
    const choice = (value, text, checked) => {
      const input = el('input', { type: 'radio', name: 'mode', value, id: `mode-${value}` });
      input.checked = checked;
      return [input, el('label', { class: 'check' }, input, text)];
    };
    const [mergeInput, mergeLabel] = choice('merge', 'Объединить: по каждой записи остаётся более позднее изменение', !locked);
    const [, replaceLabel] = choice('replace', 'Заменить: всё, что есть сейчас, будет удалено', locked);
    openDialog('Импорт копии', [
      el('p', {}, `В файле: ${total || 'пустой проект'}.${attached.length ? ` Фото и PDF: ${attached.length}.` : ''}`),
      el('fieldset', {}, el('legend', {}, 'Что сделать'), locked ? null : mergeLabel, shared && !locked ? null : replaceLabel),
      locked ? null : el('div', { id: 'merge-report' }, el('p', {}, 'При объединении:'),
        el('dl', {}, ...[['Добавится', report.added], ['Обновится', report.updated], ['Удалится (удалено на другом устройстве)', report.removed],
          ['Останется ваша более поздняя версия', report.kept]].flatMap(([title, list]) => [el('dt', {}, title), el('dd', {}, names(list))]))),
    ], 'Импортировать', async () => {
      await files.putMissing(attached);
      if (!locked) core.adopt();
      const previous = app.state;
      // Слияние считается заново: пока окно открыто, данные могли измениться в другой вкладке.
      const mergeNow = !locked && mergeInput.checked;
      core.commit(mergeNow ? merge(app.state, next).state : next, { remote: locked && shared });
      if (locked && shared) {
        core.saveMeta({ epoch: '' });
        sync.run();
      }
      core.notify(mergeNow ? 'Копии объединены.' : 'Данные заменены.', false, locked ? null : core.undoButton(previous));
    });
  }

  // --- Сервер ---

  const showMoment = (time) => new Date(time).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

  // Короткое состояние для шапки: [значок, текст, вид].
  function syncState() {
    const waiting = sync.pending();
    const { phase, filesLeft } = sync.status;
    if (!sync.linked()) return ['alert', 'Войти', 'warn'];
    if (phase === 'login') return ['alert', 'Войдите снова', 'warn'];
    if (phase === 'error') return ['alert', 'Ошибка обмена', 'bad'];
    if (phase === 'offline') return ['offline', waiting ? `Без связи · ждут: ${waiting}` : 'Без связи', 'warn'];
    if (phase === 'busy') return ['sync', filesLeft ? `Фото: ${filesLeft}` : 'Обмен…', 'busy'];
    return waiting ? ['sync', `Ждут: ${waiting}`, 'busy'] : ['check', 'Сохранено', 'good'];
  }

  function syncChip() {
    const [name, text, tone] = syncState();
    const needsLogin = !sync.linked() || sync.status.phase === 'login';
    return iconButton(name, `Обмен с сервером: ${text}`, () => (needsLogin ? login() : core.go('data')), { text, id: 'sync-chip', class: `chip ${tone}` });
  }

  function field(id, label, props = {}) {
    const input = el('input', { type: 'text', id, ...props });
    return [input, el('div', { class: 'field' }, el('label', { for: id }, label), input)];
  }

  // Данные есть и здесь, и на сервере: решает человек, а не программа.
  const askWhatToKeep = () => new Promise((resolve) => {
    let answer = '';
    const option = (value, text, hint) => {
      const input = el('input', { type: 'radio', name: 'keep', value, id: `keep-${value}` });
      return [input, el('label', { class: 'check' }, input, el('span', {}, text, el('span', { class: 'muted block' }, hint)))];
    };
    const [mergeInput, mergeLabel] = option('merge', 'Объединить', 'Это один и тот же проект: записи отсюда добавятся к общим');
    const [serverInput, serverLabel] = option('server', 'Взять проект с сервера', 'Здешние записи — проба или другой дом. Копия с ними сначала скачается');
    mergeInput.checked = true;
    openDialog('Данные есть и здесь, и на сервере', [mergeLabel, serverLabel], 'Продолжить', async () => {
      if (serverInput.checked && !(await exportProject(true))) throw new Error('Копия не сохранилась, поэтому записи на устройстве не тронуты.');
      answer = serverInput.checked ? 'server' : 'merge';
    }, { onClose: () => resolve(answer) });
  });

  function login() {
    const [name, nameField] = field('login-name', 'Имя', { autocomplete: 'username', autocapitalize: 'none', maxlength: 60 });
    const [password, passwordField] = field('login-password', 'Пароль', { type: 'password', autocomplete: 'current-password', maxlength: 200 });
    name.value = core.meta().user || '';
    openDialog('Вход', [el('p', { class: 'muted' }, 'Учётную запись создаёт тот, кто установил сервер.'), nameField, passwordField], 'Войти', async () => {
      if (!name.value.trim() || !password.value) throw new Error('Введите имя и пароль.');
      await sync.login(name.value, password.value, async () => {
        const answer = await askWhatToKeep();
        if (!answer) {
          await sync.logout();
          throw new Error('Вход отменён: выберите, что делать с данными.');
        }
        return answer;
      });
      app.render();
    });
  }

  function changePassword() {
    const [current, currentField] = field('password-current', 'Нынешний пароль', { type: 'password', autocomplete: 'current-password', maxlength: 200 });
    const [next, nextField] = field('password-next', 'Новый пароль, не короче 10 знаков', { type: 'password', autocomplete: 'new-password', maxlength: 200 });
    openDialog('Сменить пароль', [currentField, nextField, empty('На остальных ваших устройствах нужно будет войти снова.')], 'Сменить', async () => {
      await sync.api('POST', 'password', { json: { current: current.value, next: next.value } });
      core.notify('Пароль сменён.');
    });
  }

  function logout() {
    const waiting = sync.pending();
    const erase = el('input', { type: 'checkbox', id: 'logout-erase' });
    openDialog('Выйти?', [
      waiting ? el('p', { class: 'over' }, `Ещё не отправлено изменений: ${waiting}. Они останутся на этом устройстве, если не стирать данные.`) : null,
      el('p', {}, 'Записи останутся на устройстве, но обмен остановится.'),
      el('label', { class: 'check' }, erase, 'Стереть проект с этого устройства'),
    ], 'Выйти', async () => {
      if (erase.checked && waiting && !root.confirm(`Стереть вместе с неотправленными изменениями (${waiting})?`)) return false;
      await sync.logout();
      if (erase.checked) {
        core.saveMeta({ epoch: '', cursor: 0, dirty: {}, conflicts: [], last: 0 });
        core.commit(emptyState(), { remote: true });
        root.localStorage.removeItem(root.Rem.storage.V1_KEY);
        core.dropDraft();
        await files.wipe();
      }
      app.render();
      return true;
    }, { danger: true });
  }

  function syncPanel() {
    if (!sync.available) return [
      el('h3', {}, 'Два устройства'),
      el('p', {}, 'Здесь программа работает без сервера, поэтому изменения сами не появятся на втором устройстве. Обмен — это две передачи файла:'),
      el('ol', {}, el('li', {}, 'На первом устройстве сохраните полную копию и отправьте файл на второе.'),
        el('li', {}, 'На втором нажмите «Импорт» → «Объединить».'),
        el('li', {}, 'Сохраните копию на втором и так же верните её на первое. Теперь данные совпадают.')),
      core.hint('Как решаются расхождения', 'По каждой записи побеждает более позднее изменение целиком. Что правили на обоих устройствах, видно в «Истории». На устройствах должны стоять правильные дата и время.',
        'Чтобы обмен шёл сам, программу можно поставить на свой сервер: как это сделать, написано в README.'),
    ];
    if (!sync.linked()) return [
      el('h3', {}, 'Синхронизация'),
      el('p', {}, 'Войдите, чтобы записи и фото появлялись на всех ваших устройствах. Без входа всё остаётся только здесь.'),
      row(button('Войти', login, { id: 'login', class: 'primary' })),
    ];
    const { user, last, backup, offset = 0, allFiles } = core.meta();
    const { phase, text } = sync.status;
    const waiting = sync.pending();
    const minutes = Math.round(Math.abs(offset) / 60000);
    const keepAll = el('input', { type: 'checkbox', id: 'all-files', onchange: () => {
      core.saveMeta({ allFiles: keepAll.checked });
      sync.run();
    } });
    keepAll.checked = Boolean(allFiles);
    return [
      el('h3', {}, 'Синхронизация'),
      phase === 'login' ? el('p', { class: 'over' }, 'Сеанс закончился. Войдите снова — изменения пока копятся здесь.') : null,
      phase === 'error' ? el('p', { class: 'over' }, `Обмен не прошёл: ${text}. Записи сохранены на устройстве, программа повторит сама.`) : null,
      phase === 'offline' ? el('p', {}, 'Сейчас нет связи с сервером. Работайте как обычно: изменения уйдут сами.') : null,
      el('dl', { class: 'pairs' }, el('dt', {}, 'Учётная запись'), el('dd', {}, user),
        el('dt', {}, 'Последний обмен'), el('dd', { id: 'sync-last' }, last ? showMoment(last) : 'ещё не было'),
        el('dt', {}, 'Ждут отправки'), el('dd', { id: 'sync-waiting' }, waiting ? `изменений: ${waiting}` : 'всё отправлено'),
        el('dt', {}, 'Копия на сервере'), el('dd', { class: backup && backup < Date.now() - 2 * 86400000 ? 'over' : '' }, backup ? showMoment(backup) : 'ещё не было')),
      minutes >= 2 ? el('p', { class: 'over' }, `Часы на этом устройстве ${offset < 0 ? 'спешат' : 'отстают'} примерно на ${minutes} мин. Порядок правок программа учла, но сроки и даты записей зависят от часов: проверьте их.`) : null,
      el('label', { class: 'check' }, keepAll, el('span', {}, 'Держать все фото на этом устройстве', el('span', { class: 'muted block' }, 'Иначе фото со второго устройства загружаются, когда вы их открываете'))),
      row(phase === 'login' ? button('Войти', login, { id: 'login', class: 'primary' }) : button('Обменяться сейчас', () => sync.run().then(app.refresh), { id: 'sync-now', class: 'primary' }),
        button('Сменить пароль', changePassword, { id: 'change-password' }),
        button('Выйти на других устройствах', () => confirmDialog('Выйти на других устройствах?', 'Пригодится, если телефон потерян. Записи на нём останутся, но новых он не получит. Если пароль могли узнать, смените и его.', 'Выйти на других', async () => {
          const { closed } = await sync.api('POST', 'logout-others');
          core.notify(`Закрыто сеансов: ${closed}.`);
        }), { id: 'logout-others' }),
        button('Выйти', logout, { id: 'logout' })),
    ];
  }

  // --- Раздел ---

  const megabytes = (bytes) => `${(bytes / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: bytes < 10485760 ? 1 : 0 })} МБ`;

  function storagePanel() {
    const box = el('div', { id: 'usage' });
    files.usage(app.state).then(({ count, total, used, quota, persisted }) => {
      const tight = quota && used > quota * 0.8;
      box.replaceChildren(el('dl', { class: 'pairs' }, el('dt', {}, 'Фото и PDF'), el('dd', {}, count === total ? String(total) : `здесь ${count} из ${total}`),
        el('dt', {}, 'Занято'), el('dd', { class: tight ? 'over' : '' }, quota ? `${megabytes(used)} из доступных ${megabytes(quota)}` : megabytes(used)),
        el('dt', {}, 'Защита от очистки'), el('dd', {}, persisted ? 'браузер не сотрёт данные сам' : 'не включена')),
      persisted ? '' : el('p', { class: 'muted' }, 'При нехватке места браузер может стереть данные сайта, а Safari — если его не открывали неделю. Установите программу на экран «Домой»: так данные надёжнее.'),
      persisted || !root.navigator.storage?.persist ? '' : row(button('Попросить браузер хранить данные', async () => {
        const ok = await root.navigator.storage.persist();
        core.notify(ok ? 'Браузер обещал не стирать данные.' : 'Браузер отказал. Установите программу на экран «Домой» и попробуйте ещё раз.', !ok);
        app.render();
      }, { id: 'persist' })));
    }).catch((error) => { box.replaceChildren(empty(error.message)); });
    return box;
  }

  function renderData() {
    const { state } = app;
    const settings = state.settings[0];
    const author = el('input', {
      type: 'text', id: 'author', maxlength: 200, autocomplete: 'off', placeholder: core.meta().user || 'Например: Анна',
      onchange: () => {
        core.deviceSet(core.AUTHOR_KEY, author.value.trim());
        core.notify('Имя сохранено.');
      },
    });
    author.value = core.deviceGet(core.AUTHOR_KEY);
    const theme = select([['auto', 'Как на устройстве'], ['light', 'Светлое'], ['dark', 'Тёмное']], root.Rem.theme.get(), {
      id: 'theme', onchange: () => core.quietly(() => root.Rem.theme.set(theme.value)),
    });
    const last = core.deviceGet(core.EXPORT_KEY);
    const rate = (value) => (value ? value.toLocaleString('ru-RU', { maximumFractionDigits: 4 }) : 'не задан');
    return [
      ...syncPanel(),
      el('h3', {}, 'Резервная копия'),
      el('p', {}, last ? `Последняя полная копия на этом устройстве: ${showDate(last)}.` : 'Полная копия ещё не сохранялась.',
        sync.linked() ? ' Сервер делает свои копии каждый день; эта пригодится, если пропадёт сам сервер.' : ' Данные лежат только в этом браузере: если его очистить или потерять телефон, без копии они пропадут.'),
      row(button('Полная копия с фото', () => exportProject(true), { id: 'export-full', class: sync.linked() ? '' : 'primary' }),
        button('Копия без фото', () => exportProject(false), { id: 'export-light' }),
        button('Импортировать копию', () => document.getElementById('import-file').click(), { id: 'data-import' })),
      empty('В копии может быть личное: телефоны, суммы, фото. Не публикуйте её.'),
      el('h3', {}, 'Проект'),
      el('dl', { class: 'pairs' }, el('dt', {}, 'Название'), el('dd', {}, settings.title || 'не задано'),
        el('dt', {}, 'Курс USD'), el('dd', {}, rate(settings.rateUsd)), el('dt', {}, 'Курс EUR'), el('dd', {}, rate(settings.rateEur)),
        settings.rateDate ? el('dt', {}, 'Дата курса') : null, settings.rateDate ? el('dd', {}, showDate(settings.rateDate)) : null),
      row(button('Название и курсы валют', () => core.openEdit('settings', settings, 'Настройки проекта'), { id: 'edit-settings' })),
      el('h3', {}, 'Это устройство'),
      el('div', { class: 'grid' }, el('div', { class: 'field' }, el('label', { for: 'author' }, 'Подпись в истории изменений'), author),
        el('div', { class: 'field' }, el('label', { for: 'theme' }, 'Оформление'), theme)),
      storagePanel(),
    ];
  }

  Object.assign(root.Rem.views, {
    report: { render: renderReport }, log: { render: renderLog, entries }, data: { render: renderData, exportProject, importFile, login, syncChip },
  });
})(globalThis);
