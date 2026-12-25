// Недельный отчёт, история изменений, копии и обмен между устройствами.
(function (root) {
  'use strict';

  const { el, button, openDialog, fileButton, download } = root.Rem.ui;
  const calc = root.Rem.calc;
  const files = root.Rem.files;
  const { CURRENCIES, KINDS, KIND_TITLES, parseState } = root.Rem.model;
  const { merge } = root.Rem.merge;
  const core = root.Rem.core;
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
    return [empty('Хранятся последние 3000 изменений с обоих устройств. Имя берётся из раздела «Данные».'),
      list.length ? entries(list.slice(0, logShown)) : empty('Изменений пока нет.'),
      list.length > logShown ? button('Показать ещё', () => {
        logShown += 200;
        app.render();
      }, { id: 'log-more' }) : null];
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
    } catch (error) {
      core.notify(`Копия не сохранена: ${error.message}`, true);
    }
  }

  const names = (list) => (list.length ? el('details', {}, el('summary', {}, `${list.length}`),
    el('ul', {}, ...list.slice(0, 100).map(({ kind, title }) => el('li', {}, `${KIND_TITLES[kind]}: ${title}`)))) : '0');

  async function importFile(file) {
    let next;
    let attached;
    try {
      const text = await file.text();
      next = parseState(text);
      attached = files.unpack(text);
    } catch (error) {
      core.notify(`Файл не импортирован: ${error.message}. Текущие данные не изменены.`, true);
      return;
    }
    const locked = app.loadError !== '';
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
      el('fieldset', {}, el('legend', {}, 'Что сделать'), locked ? null : mergeLabel, replaceLabel),
      locked ? null : el('div', { id: 'merge-report' }, el('p', {}, 'При объединении:'),
        el('dl', {}, ...[['Добавится', report.added], ['Обновится', report.updated], ['Удалится (удалено на другом устройстве)', report.removed],
          ['Останется ваша более поздняя версия', report.kept]].flatMap(([title, list]) => [el('dt', {}, title), el('dd', {}, names(list))]))),
    ], 'Импортировать', async () => {
      await files.putMissing(attached);
      const previous = app.state;
      // Слияние считается заново: пока окно открыто, данные могли измениться в другой вкладке.
      const mergeNow = !locked && mergeInput.checked;
      core.commit(mergeNow ? merge(app.state, next).state : next);
      core.notify(mergeNow ? 'Копии объединены.' : 'Данные заменены.', false, locked ? null : core.undoButton(previous));
    });
  }

  function renderData() {
    const { state } = app;
    const settings = state.settings[0];
    const author = el('input', {
      type: 'text', id: 'author', maxlength: 200, autocomplete: 'off',
      onchange: () => {
        core.deviceSet(core.AUTHOR_KEY, author.value.trim());
        core.notify('Имя сохранено.');
      },
    });
    author.value = core.deviceGet(core.AUTHOR_KEY);
    const size = el('p', { class: 'muted', id: 'usage' });
    files.usage(state).then(({ count, bytes }) => {
      size.textContent = `Фото и PDF на этом устройстве: ${count}, ${(bytes / 1048576).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ.`;
    }).catch((error) => { size.textContent = error.message; });
    const last = core.deviceGet(core.EXPORT_KEY);
    const rate = (value) => (value ? value.toLocaleString('ru-RU', { maximumFractionDigits: 4 }) : 'не задан');
    return [
      el('h3', {}, 'Проект'),
      el('p', {}, `Название: ${settings.title || 'не задано'}. Курс USD: ${rate(settings.rateUsd)}, EUR: ${rate(settings.rateEur)}${settings.rateDate ? ` на ${showDate(settings.rateDate)}` : ''}.`),
      row(button('Название и курсы валют', () => core.openEdit('settings', settings, 'Настройки проекта'), { id: 'edit-settings' })),
      el('div', { class: 'field' }, el('label', { for: 'author' }, 'Кто работает на этом устройстве (подпись в истории изменений)'), author),
      el('h3', {}, 'Резервная копия'),
      el('p', {}, last ? `Последняя полная копия: ${showDate(last)}.` : 'Полная копия ещё не сохранялась.', ' Данные лежат только в этом браузере: если его очистить или потерять телефон, без копии они пропадут.'),
      size,
      row(button('Полная копия с фото', () => exportProject(true), { id: 'export-full', class: 'primary' }),
        button('Копия без фото', () => exportProject(false), { id: 'export-light' }),
        button('Импортировать копию', () => document.getElementById('import').click(), { id: 'data-import' })),
      el('h3', {}, 'Два устройства'),
      el('p', {}, 'Общего сервера нет, поэтому изменения сами не появятся на втором устройстве. Обмен занимает две передачи файла:'),
      el('ol', {}, el('li', {}, 'На первом устройстве сохраните полную копию и отправьте файл на второе — мессенджером, почтой или через общий диск.'),
        el('li', {}, 'На втором нажмите «Импорт» → «Объединить».'),
        el('li', {}, 'Сохраните копию на втором и таким же образом верните её на первое. Теперь данные совпадают.')),
      empty('По каждой записи побеждает более позднее изменение целиком. Если вы оба поправили одну и ту же запись, останется одна версия; что правили на обоих устройствах, видно в «Истории» (длинный текст там сокращён). На обоих устройствах должны стоять правильные дата и время.'),
      empty('В копии может быть личное: телефоны, суммы, фото. Не публикуйте её.'),
    ];
  }

  Object.assign(root.Rem.views, {
    report: { render: renderReport }, log: { render: renderLog, entries }, data: { render: renderData, exportProject, importFile },
  });
})(globalThis);
