// Сводка: что требует внимания сегодня.
(function (root) {
  'use strict';

  const { el, button, icon, iconButton, openDialog, confirmDialog } = root.Rem.ui;
  const seeds = root.Rem.seeds;
  const sync = root.Rem.sync;
  const calc = root.Rem.calc;
  const { CURRENCIES, KINDS, FIELDS, KIND_TITLES, titleOf } = root.Rem.model;
  const core = root.Rem.core;
  const { app, today, showDate, showDays, showSums, empty, go } = core;

  // Раздел, в котором показываются записи каждого вида.
  const TAB_OF = {
    stages: 'stages', criteria: 'stages', tasks: 'stages', checks: 'checks', lists: 'lists', budget: 'budget', expenses: 'expenses',
    payments: 'payments', materials: 'materials', contacts: 'contacts', orders: 'orders', documents: 'documents', defects: 'defects',
    risks: 'risks', decisions: 'decisions', diary: 'diary', rooms: 'rooms', marks: 'plan', settings: 'data',
  };
  const openRecord = (kind, id) => go(TAB_OF[kind], kind, id);

  const tiles = (list) => el('div', { class: 'tiles' }, ...list.map(([id, label, value, detail, tab, bad]) => {
    const node = button('', () => go(tab), { class: `tile ${bad ? 'bad' : ''}`, id: `tile-${id}` });
    node.append(el('span', { class: 'tile-label' }, label), el('span', { class: 'tile-value' }, value), el('span', { class: 'tile-detail' }, detail));
    return node;
  }));

  const SHOWN = 6;
  // short — показать первые несколько: просроченных может быть много.
  function eventList(events, idPrefix, short = false) {
    const all = !short || app.printing || app.filters[idPrefix] === 'all' || events.length <= SHOWN + 2;
    const list = all ? events : events.slice(0, SHOWN);
    return el('div', {}, eventItems(list, idPrefix), all ? null : button(`Показать все: ${events.length}`, () => {
      app.filters[idPrefix] = 'all';
      app.render();
    }, { id: `all-${idPrefix}`, class: 'wide-button' }));
  }

  function eventItems(events, idPrefix) {
    return el('ul', { class: 'events' }, ...events.map((event) => el('li', { class: event.date < today() ? 'late' : '' },
      el('span', { class: 'event-date' }, `${showDate(event.date)} · ${showDays(event.date)}`),
      button(event.title, () => openRecord(event.kind, event.id), { class: 'link', id: `${idPrefix}-${event.kind}-${event.id}-${event.date}` }),
      el('span', { class: 'muted' }, event.what))));
  }

  // Предупреждения, у которых нет своей даты.
  function warnings() {
    const { state } = app;
    const list = [];
    const add = (text, tab, kind, id) => list.push(el('li', {}, button(text, () => (id ? openRecord(kind, id) : go(tab)),
      { class: 'link', id: `warn-${tab}-${id || list.length}` })));
    for (const defect of state.defects) {
      if (defect.severity === 'blocker' && ['open', 'doing'].includes(defect.status)) add(`Блокирующий дефект: ${defect.title}`, 'defects', 'defects', defect.id);
    }
    for (const risk of state.risks) {
      if (risk.status === 'open' && risk.probability * risk.impact >= 6) add(`Высокий риск: ${risk.title}`, 'risks', 'risks', risk.id);
    }
    for (const { id, before } of calc.stageConflicts(state.stages)) {
      add(`«${core.stageTitle(id)}» по плану начинается раньше, чем закончится «${core.stageTitle(before)}»`, 'timeline');
    }
    for (const stage of calc.coldStages(state.stages)) {
      add(`«${core.stageTitle(stage.id)}» захватывает ноябрь–март: при температуре ниже +5 °C бетону и кладке нужны прогрев или добавки`, 'timeline');
    }
    for (const conflict of core.meta().conflicts || []) {
      list.push(el('li', {}, button(`Правили оба: ${titleOf(conflict.kind, conflict.lost)}. Посмотреть вторую версию`, () => showConflict(conflict), { class: 'link', id: `conflict-${conflict.id}` })));
    }
    const unpriced = calc.totalInByn(calc.forecast(state, CURRENCIES), calc.ratesOf(state)) === null;
    if (unpriced) add('Есть суммы в валюте без курса: задайте курс, чтобы видеть общий итог', 'data');
    return list;
  }

  // Две версии одной записи: осталась более поздняя, но вторую можно вернуть.
  function showConflict({ id, kind, record, lost, by, at }) {
    const now = app.state[kind].find((item) => item.id === record);
    const close = () => sync.api('DELETE', `conflicts/${id}`).then(() => {
      core.saveMeta({ conflicts: (core.meta().conflicts || []).filter((item) => item.id !== id) });
      app.render();
    });
    const dialog = openDialog(`${KIND_TITLES[kind]}: ${titleOf(kind, lost)}`, [
      el('p', {}, `Эту запись изменили на двух устройствах, не видя правок друг друга (${new Date(at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}, отправил: ${by}). Осталась более поздняя версия${now ? '' : ' — удаление'}.`),
      now ? el('p', { class: 'muted' }, 'Что изменится, если вернуть вторую версию:') : null,
      now ? el('p', { class: 'log-text' }, core.describe(kind, now, lost) || 'Отличий уже нет.') : null,
      button('Оставить как есть', () => close().then(() => dialog.close(), (error) => core.notify(error.message, true)), { id: 'conflict-keep' }),
    ], 'Вернуть вторую версию', async () => {
      const { id: ignored, updated, ...content } = lost;
      // Сначала вернуть, потом убрать с сервера: если вернуть не получится, вторая версия не должна пропасть.
      core.change([{ kind, id: record, record: content }], 'Возвращена версия с другого устройства');
      await close();
    });
  }

  // Когда последняя копия далеко, а сервера нет, единственный экземпляр данных — в этом браузере.
  const BACKUP_DAYS = 7;
  function backupWarning() {
    if (sync.linked()) return '';
    const last = core.deviceGet(core.EXPORT_KEY);
    const days = last ? calc.dayNumber(today()) - calc.dayNumber(last) : Infinity;
    const changed = app.state.log.filter((entry) => !last || entry.updated > Date.parse(`${last}T23:59:59`)).length;
    if (days < BACKUP_DAYS || changed < 5) return '';
    return last ? `Копия устарела: ей ${days} дн., с тех пор изменений — ${changed}. Сохраните новую.`
      : 'Копии ещё нет: все записи только в этом браузере. Сохраните полную копию.';
  }

  // --- Первый запуск ---

  function createPlan() {
    const title = el('input', { type: 'text', id: 'plan-title', maxlength: 200, placeholder: 'Например: Дом у леса' });
    const start = el('input', { type: 'date', id: 'plan-start', min: '1900-01-01', max: '9999-12-31' });
    start.value = today();
    const boxes = seeds.PLAN.map(([id, days]) => {
      const box = el('input', { type: 'checkbox', value: id });
      box.checked = id !== 'basement';
      return [box, el('label', { class: 'check' }, box, el('span', {}, core.stageTitle(id), el('span', { class: 'muted' }, ` · ${Math.round(days / 7)} нед.`)))];
    });
    const read = () => seeds.typicalPlan({ title: title.value.trim(), start: start.value, skip: boxes.filter(([box]) => !box.checked).map(([box]) => box.value) });
    const result = el('p', { class: 'muted', role: 'status' });
    const show = () => { result.textContent = start.value && start.validity.valid ? `Ориентировочное окончание: ${showDate(read().end)}.` : 'Укажите дату начала.'; };
    const dialog = openDialog('Типовой план дома', [
      el('p', { class: 'muted' }, 'Появятся этапы с датами, задачи по порядку, критерии приёмки, список документов, статьи бюджета без сумм и чек-листы. Всё можно поправить.'),
      el('div', { class: 'field' }, el('label', { for: 'plan-title' }, 'Название проекта'), title),
      el('div', { class: 'field' }, el('label', { for: 'plan-start' }, 'Когда начинаете'), start),
      el('fieldset', {}, el('legend', {}, 'Какие этапы нужны'), ...boxes.map(([, label]) => label)), result,
      el('p', { class: 'muted' }, 'Сроки — ориентир для дома из блоков. Сверьте их с проектом, погодой и бригадами.'),
    ], 'Создать план', () => {
      if (!start.value || !start.validity.valid) throw new Error('Укажите дату начала.');
      core.change(read().changes, '', 'Типовой план дома');
      core.notify('План готов. Проверьте даты этапов в разделе «Сроки».');
      root.scrollTo(0, 0);
    });
    dialog.addEventListener('input', show);
    show();
  }

  const choice = (id, iconName, title, text, action) => {
    const node = button('', action, { class: 'choice', id });
    node.append(icon(iconName), el('span', {}, el('b', {}, title), el('span', { class: 'muted' }, text)));
    return node;
  };

  const welcome = () => el('div', { class: 'welcome' },
    el('h3', {}, 'Стройка дома — под контролем'),
    el('p', {}, 'Сроки, деньги, материалы, документы и дефекты в одном месте. Записывайте с телефона прямо на участке, даже без связи.'),
    choice('start-plan', 'works', 'Создать типовой план', 'Этапы, задачи, документы и чек-листы за минуту', createPlan),
    sync.available && !sync.linked() ? choice('start-login', 'sync', 'Войти', 'Проект уже ведёт второй человек или другое устройство', () => root.Rem.views.data.login()) : null,
    choice('start-import', 'import', 'Открыть копию', 'Есть файл rem-planner-….json', () => document.getElementById('import-file').click()),
    choice('start-stages', 'plus', 'Начать с пустого проекта', 'Заполнить этапы самостоятельно', () => go('stages')));

  function draftPanel() {
    const saved = core.draft();
    if (!saved) return null;
    return el('div', { class: 'panel draft' }, el('p', {}, el('b', {}, 'Незаконченная запись'), ` — ${saved.title.toLowerCase()}${saved.record.title ? `: ${saved.record.title}` : ''}`),
      core.row(button('Продолжить', () => core.openNew(saved.kind, saved.title, saved.record, { quick: saved.quick, restored: saved }), { class: 'primary', id: 'draft-continue' }),
        button('Удалить черновик', () => confirmDialog('Удалить черновик?', 'Введённое пропадёт.', 'Удалить', () => {
          core.dropDraft();
          app.render();
        }), { id: 'draft-drop' })));
  }

  // --- Быстрая запись ---

  // Этап, на котором стройка сейчас: он подставляется в новые записи.
  function currentStage() {
    const open = app.state.stages.filter((stage) => stage.need === 'yes' && !stage.closed);
    return open.find((stage) => stage.start && stage.start <= today()) || open.find((stage) => app.state.tasks.some((task) => task.stageId === stage.id)) || null;
  }
  const stageNow = () => ({ stageId: currentStage()?.id || '' });
  const lastOf = (kind, field, value) => app.state[kind].at(-1)?.[field] ?? value;

  // Вид, значок, название, подсказка и начальные значения.
  const QUICK = [
    ['expenses', 'money', 'Расход', 'Сумма и фото чека', 'Новый расход', () => ({ date: today(), ...stageNow(), currency: lastOf('expenses', 'currency', 'BYN'), category: lastOf('expenses', 'category', 'materials') }), 'expense'],
    ['defects', 'alert', 'Дефект', 'Фото и что не так', 'Новый дефект', () => ({ date: today(), severity: 'medium', ...stageNow() }), 'defect'],
    ['tasks', 'works', 'Задача', 'Что сделать и к какому дню', 'Новая задача', stageNow, 'task'],
    ['diary', 'diary', 'Запись в дневник', 'Что было сегодня, фото', 'Новая запись', () => ({ date: today(), ...stageNow() }), 'diary'],
  ];

  function quickAdd() {
    const dialog = openDialog('Что записать?', [el('div', { class: 'choices' }, ...QUICK.map(([kind, iconName, title, text, heading, initial, id]) =>
      choice(`add-quick-${id}`, iconName, title, text, () => {
        dialog.close();
        core.openNew(kind, heading, initial(), { quick: true });
      })))]);
    dialog.classList.add('sheet');
  }

  const nowStage = (stage) => {
    const percent = calc.stagePercent(stage, app.state.tasks) || 0;
    const late = stage.end && stage.end < today();
    const node = button('', () => openRecord('stages', stage.id), { class: 'now-stage', id: 'now-stage' });
    node.append(el('span', { class: 'muted' }, 'Сейчас'), el('b', {}, core.stageTitle(stage.id)),
      el('span', { class: late ? 'over' : 'muted' }, stage.end ? `${late ? 'срок был' : 'до'} ${showDate(stage.end)}` : 'срок не задан'),
      el('progress', { max: 100, value: percent, 'aria-label': 'Выполнение этапа' }), el('span', { class: 'now-percent' }, `${percent}%`));
    return node;
  };

  function render() {
    const { state } = app;
    const now = today();
    const untouched = KINDS.every((kind) => state[kind].every((record) => record.updated === 0));
    if (untouched) return [draftPanel(), welcome()];
    const events = calc.deadlines(state);
    const soon = calc.addDays(now, 14);
    const late = events.filter((event) => event.date < now);
    const next = events.filter((event) => event.date >= now && event.date <= soon);
    const tasks = calc.progress(state.tasks, now);
    const stages = state.stages.filter((stage) => stage.need === 'yes');
    const rows = calc.moneyRows(state);
    const rates = calc.ratesOf(state);
    const sums = (field) => {
      const list = calc.sumByCurrency(rows.map((item) => ({ amount: item[field], currency: item.currency })), CURRENCIES);
      const total = list.length > 1 ? calc.totalInByn(list, rates) : null;
      return total === null ? showSums(list) : showSums([{ amount: total, currency: 'BYN' }]);
    };
    const over = rows.some((item) => item.plan > 0 && item.actual > item.plan);
    const defects = state.defects.filter((defect) => ['open', 'doing'].includes(defect.status));
    const blockers = defects.filter((defect) => defect.severity === 'blocker').length;
    const warn = warnings();
    const backup = backupWarning();
    const stage = currentStage();
    return [
      draftPanel(),
      backup ? el('div', { class: 'panel attention', id: 'backup-warning' }, el('p', {}, backup),
        core.row(button('Сохранить копию', () => root.Rem.views.data.exportProject(true), { id: 'backup-now', class: 'primary' }))) : null,
      stage ? nowStage(stage) : null,
      tiles([
        ['progress', 'Готовность дома', `${calc.projectPercent(state)}%`, `закрыто этапов: ${stages.filter((item) => item.closed).length} из ${stages.length}`, 'stages'],
        ['tasks', 'Задачи', `${tasks.done} из ${tasks.total}`, tasks.overdue ? `просрочено: ${tasks.overdue}` : 'просроченных нет', 'stages', tasks.overdue > 0],
        ['money', 'Потрачено', sums('actual'), over ? 'есть статьи с перерасходом' : `план: ${sums('plan')}`, 'budget', over],
        ['defects', 'Дефекты в работе', String(defects.length), blockers ? `блокирующих: ${blockers}` : `всего записано: ${state.defects.length}`, 'defects', blockers > 0],
      ]),
      el('div', { class: 'quick' }, ...QUICK.map(([kind, iconName, title, , heading, initial, id]) => iconButton(iconName, `Добавить: ${title.toLowerCase()}`,
        () => core.openNew(kind, heading, initial(), { quick: true }), { id: `quick-${id}`, text: title === 'Запись в дневник' ? 'Дневник' : title }))),
      late.length ? el('h3', {}, `Просрочено: ${late.length}`) : null,
      late.length ? eventList(late, 'late', true) : null,
      warn.length ? el('h3', {}, 'Требует внимания') : null,
      warn.length ? el('ul', { class: 'events warnings' }, ...warn) : null,
      el('h3', {}, 'Ближайшие две недели'),
      next.length ? eventList(next, 'next', true) : empty('Сроков нет.'),
    ];
  }

  // Поиск по всем текстовым полям, подписям статусов и связям.
  function search(query) {
    const words = query.toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return KINDS.filter((kind) => TAB_OF[kind] && kind !== 'settings').flatMap((kind) => app.state[kind].map((record) => {
      const text = [titleOf(kind, record), KIND_TITLES[kind], ...FIELDS[kind].map((field) => {
        const value = record[field.name];
        if (field.type === 'select') return core.optionTitle(kind, field.name, value);
        if (field.type === 'ref') return core.refTitle(field.kind, value);
        if (field.type === 'files') return value.map((file) => file.name).join(' ');
        // Сумму ищут так, как видят её на экране: «1200,50» и «1 200,50».
        if (field.type === 'money') return `${String(value).replace('.', ',')}\n${value.toFixed(2).replace('.', ',')}\n${core.showMoney(value)}`;
        if (field.type === 'date') return value && showDate(value);
        return Array.isArray(value) || value === null ? '' : String(value).replace('.', ',');
      })].join('\n').toLocaleLowerCase('ru');
      return words.every((word) => text.includes(word)) ? { kind, record } : null;
    }).filter(Boolean));
  }

  function renderSearch(query) {
    const found = search(query);
    if (!query.trim()) return [empty('Введите слово: название, фамилию, материал, сумму.')];
    return [el('p', { role: 'status' }, found.length ? `Найдено: ${found.length}` : 'Ничего не найдено.'),
      el('ul', { class: 'events' }, ...found.slice(0, 200).map(({ kind, record }) => el('li', {},
        el('span', { class: 'event-date' }, KIND_TITLES[kind]),
        button(titleOf(kind, record), () => openRecord(kind, record.id), { class: 'link', id: `found-${kind}-${record.id}` }))))];
  }

  root.Rem.views.home = { render, renderSearch, eventList, quickAdd, createPlan };
})(globalThis);
