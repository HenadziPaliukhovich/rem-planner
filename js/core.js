// Состояние проекта, запись изменений и общие части разделов.
(function (root) {
  'use strict';

  const { STAGES, FIELDS, isFixed, blank, checkRecord, stageTitle, optionsOf, optionTitle, titleOf } = root.Rem.model;
  const calc = root.Rem.calc;
  const { trimLog } = root.Rem.merge;
  const ui = root.Rem.ui;
  const { el, button, select, confirmDialog, recordDialog, fileButton } = ui;
  const storage = root.Rem.storage;
  const browserStorage = () => root.localStorage;
  const AUTHOR_KEY = 'rem-planner:author';
  const EXPORT_KEY = 'rem-planner:last-export';
  const MAX_LOG_TEXT = 2000;

  const loaded = storage.load(browserStorage);
  // Всё, что меняется во время работы. filters живут до закрытия страницы.
  const app = { state: loaded.state, loadError: loaded.error, storedText: loaded.raw, render: () => {}, filters: {} };
  const notice = document.getElementById('notice');

  const today = () => calc.isoDate(new Date());
  // randomUUID недоступен при открытии по http с телефона.
  const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  ui.source.state = () => app.state;
  ui.source.newId = newId;

  // Настройки самого устройства, в проект не входят.
  function deviceGet(key) {
    try {
      return root.localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }
  function deviceSet(key, value) {
    try {
      root.localStorage.setItem(key, value);
    } catch {
      // Без хранилища об этом уже сообщает основная запись.
    }
  }

  const showDate = (iso) => iso.split('-').reverse().join('.');
  const showMoney = (value) => value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const showNumber = (value) => value.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
  const showSum = ({ amount, currency }) => `${showMoney(amount)} ${currency}`;
  const showSums = (list) => (list.length ? list.map(showSum).join(' + ') : '0');
  const showDays = (iso) => {
    const days = calc.dayNumber(iso) - calc.dayNumber(today());
    if (days === 0) return 'сегодня';
    if (days === 1) return 'завтра';
    return days > 0 ? `через ${days} дн.` : `${-days} дн. назад`;
  };

  function notify(text, isError = false, action = null) {
    notice.replaceChildren(text, ...(action ? [' ', action] : []));
    notice.classList.toggle('error', isError);
  }

  // --- Запись ---

  // Новое состояние принимается, только если оно записалось.
  function commit(next) {
    try {
      storage.save(browserStorage, next);
    } catch {
      throw new Error('Не удалось сохранить: нет места или доступа к хранилищу. Изменение не принято.');
    }
    app.state = next;
    app.loadError = '';
    notify('');
    app.render();
  }

  const undoButton = (previous) => button('Отменить', () => {
    try {
      commit(previous);
      notify('Отменено.');
    } catch (error) {
      notify(error.message, true);
    }
  }, { id: 'undo' });

  function showValue(field, value) {
    if (value === '' || value === null || (Array.isArray(value) && !value.length)) return '—';
    if (field.type === 'date') return showDate(value);
    if (field.type === 'select') return field.options.find(([key]) => key === value)[1];
    if (field.type === 'files') return `${value.length} шт.`;
    if (field.type === 'ref' || field.type === 'refs') {
      return [value].flat().map((id) => refTitle(field.kind, id) || 'удалено').join(', ');
    }
    return typeof value === 'number' ? showNumber(value) : value.slice(0, 100);
  }

  const changedFields = (kind, before, after) =>
    FIELDS[kind].filter(({ name }) => JSON.stringify(before[name]) !== JSON.stringify(after[name]));

  // Перемещения по плану в историю не пишутся: их много, и они ничего не объясняют.
  function describe(kind, before, after) {
    return changedFields(kind, before, after).filter(({ name }) => name !== 'x' && name !== 'y')
      .map((field) => `${field.label}: ${showValue(field, before[field.name])} → ${showValue(field, after[field.name])}`)
      .join('\n').slice(0, MAX_LOG_TEXT);
  }

  // Правила, которые затрагивают несколько полей или записей. Возвращает запись, дополненную датами.
  function applyRules(state, kind, id, before, record) {
    const next = { ...record };
    const requireOrder = (from, to, message) => {
      if (next[from] && next[to] && next[from] > next[to]) throw new Error(message);
    };
    const changed = (name) => JSON.stringify(before?.[name]) !== JSON.stringify(next[name]);
    if (kind === 'tasks' || kind === 'stages') {
      if (changed('after') && calc.makesCycle(state[kind], id, next.after)) {
        throw new Error('Зависимости замыкаются в круг: проверьте, что должно идти раньше.');
      }
    }
    if (kind === 'stages') requireOrder('start', 'end', 'Окончание раньше начала.');
    if (kind === 'tasks') {
      requireOrder('start', 'due', 'Срок раньше начала.');
      const waiting = calc.waitingTasks(next, state.tasks);
      if (next.status !== 'todo' && waiting.length && (changed('status') || changed('after'))) {
        throw new Error(`Сначала завершите: ${waiting.map((task) => task.title).join('; ')}.`);
      }
      if (next.status !== 'done') next.doneOn = '';
      else if (before?.status !== 'done') next.doneOn = today();
    }
    if (kind === 'orders' && next.status === 'accepted' && !next.accepted) next.accepted = today();
    return next;
  }

  // changes: { kind, id, record } — добавить или изменить; { kind, id, remove: true } — удалить.
  // Все изменения проходят одной записью: либо все, либо ни одного.
  function change(changes, reason = '') {
    const state = { ...app.state };
    const log = [];
    let touched = false;
    for (const { kind, id, record, remove } of changes) {
      const before = state[kind].find((item) => item.id === id);
      const updated = Math.max(Date.now(), (before?.updated || 0) + 1);
      const note = (action, title, text) => log.push({
        id: newId(), updated, by: deviceGet(AUTHOR_KEY).slice(0, 200), kind, record: id, action, title, text, reason,
      });
      if (remove) {
        state[kind] = state[kind].filter((item) => item.id !== id);
        state.deleted = [...state.deleted.filter((mark) => mark.kind !== kind || mark.id !== id), { kind, id, updated }];
        note('delete', titleOf(kind, before), '');
        touched = true;
        continue;
      }
      const full = checkRecord(kind, { ...(before || blank(kind)), ...record }).record;
      const next = { id, updated, ...applyRules(state, kind, id, before, full) };
      if (before && !changedFields(kind, before, next).length) continue;
      touched = true;
      state[kind] = before ? state[kind].map((item) => (item.id === id ? next : item)) : [...state[kind], next];
      state.deleted = state.deleted.filter((mark) => mark.kind !== kind || mark.id !== id);
      const text = before ? describe(kind, before, next) : '';
      if (!before) note('add', titleOf(kind, next), '');
      else if (text) note('edit', titleOf(kind, next), text);
    }
    if (!touched) return;
    state.log = trimLog([...state.log, ...log]);
    commit(state);
  }

  const save = (kind, id, record, reason) => change([{ kind, id, record }], reason);

  // Изменение прямо со страницы, без окна: ошибка показывается в строке уведомлений.
  function quietly(action, onError = () => {}) {
    try {
      action();
    } catch (error) {
      onError();
      notify(error.message, true);
    }
  }

  // --- Кнопки записей ---

  const refTitle = (kind, id) => {
    if (kind === 'stages') return id ? stageTitle(id) : '';
    const record = app.state[kind].find((item) => item.id === id);
    return record ? titleOf(kind, record) : '';
  };

  const REASON_KINDS = ['stages', 'budget', 'defects', 'decisions', 'orders'];

  function openNew(kind, title, initial = {}, afterSave = []) {
    recordDialog(FIELDS[kind], title, blank(kind, initial), (record) =>
      change([{ kind, id: newId(), record }, ...afterSave]));
  }

  function openEdit(kind, item, title = 'Изменить') {
    recordDialog(FIELDS[kind], title, item, (record, reason) => save(kind, item.id, record, reason),
      { askReason: REASON_KINDS.includes(kind) });
  }

  const addButton = (kind, text, title, initial = () => ({}), id = `add-${kind}`) =>
    button(text, () => openNew(kind, title, initial()), { id, class: 'primary' });

  const editButton = (kind, item, title) => button('Изменить', () => openEdit(kind, item, title), { id: `edit-${kind}-${item.id}` });

  function deleteButton(kind, item) {
    if (isFixed(kind, item.id)) return null;
    return button('Удалить', () => confirmDialog('Удалить запись?', titleOf(kind, item), 'Удалить', () => {
      const previous = app.state;
      change([{ kind, id: item.id, remove: true }]);
      notify('Запись удалена.', false, undoButton(previous));
    }), { id: `delete-${kind}-${item.id}` });
  }

  function statusSelect(kind, item) {
    return select(optionsOf(kind, 'status'), item.status, {
      id: `status-${kind}-${item.id}`,
      'aria-label': `Статус: ${titleOf(kind, item)}`,
      onchange: (event) => quietly(() => save(kind, item.id, { status: event.target.value }),
        () => { event.target.value = item.status; }),
    });
  }

  const checkbox = (kind, item) => {
    const box = el('input', {
      type: 'checkbox', id: `status-${kind}-${item.id}`,
      onchange: () => quietly(() => save(kind, item.id, { status: box.checked ? 'yes' : 'no' })),
    });
    box.checked = item.status === 'yes';
    return box;
  };

  // Строка чек-листа: отметка, правка, удаление.
  const checkRow = (kind, item) => el('li', { class: 'check-row', id: `card-${kind}-${item.id}`, tabindex: -1 },
    el('label', { class: 'check' }, checkbox(kind, item), item.title), editButton(kind, item, 'Изменить пункт'), deleteButton(kind, item));

  // Добавляет заготовки, которых ещё нет и которые не удаляли.
  function seedButton(kind, items, text, id = `seed-${kind}`) {
    const missing = items.filter((item) => !app.state[kind].some((record) => record.id === item.id)
      && !app.state.deleted.some((mark) => mark.kind === kind && mark.id === item.id));
    if (!missing.length) return null;
    return button(text, () => quietly(() => change(missing.map(({ id: seedId, ...record }) => ({ kind, id: seedId, record })))), { id });
  }

  // --- Общий вид ---

  const empty = (text) => el('p', { class: 'muted' }, text);
  const fact = (label, value) => (value ? el('p', { class: 'fact' }, el('b', {}, `${label}: `), value) : null);
  const link = (url, text = 'Открыть ссылку') => (url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : null);
  const phone = (number) => {
    const digits = number.replace(/[^\d+]/g, '');
    return digits ? el('a', { href: `tel:${digits}` }, number) : number;
  };
  const gallery = (kind, item) => (item.files.length
    ? el('div', { class: 'thumbs' }, ...item.files.map((file) => fileButton(file, `file-${kind}-${item.id}`))) : null);

  function card(kind, item, details, controls, modifier = '') {
    return el('li', { class: `card ${modifier}`, id: `card-${kind}-${item.id}`, tabindex: -1 },
      el('div', { class: 'card-body' }, el('p', { class: 'card-title' }, titleOf(kind, item)), ...details, item.files ? gallery(kind, item) : null),
      el('div', { class: 'actions' }, ...controls));
  }

  const cards = (list) => el('ul', { class: 'cards' }, ...list);
  const row = (...items) => el('div', { class: 'actions toolbar' }, ...items);

  function table(caption, headers, rows) {
    return el('table', {},
      el('caption', {}, caption),
      el('thead', {}, el('tr', {}, ...headers.map((header) => el('th', { scope: 'col' }, header)))),
      el('tbody', {}, ...rows.map((cells) => el('tr', {},
        ...cells.map((cell, index) => el('td', { 'data-label': headers[index] }, cell))))));
  }

  // Отбор по полям-спискам. fields: [имя поля, подпись, варианты].
  function filterBar(name, fields) {
    const chosen = app.filters[name] ||= {};
    return el('div', { class: 'filters' }, ...fields.map(([field, label, options]) => {
      const current = options.some(([key]) => key === chosen[field]) ? chosen[field] : '*';
      return el('label', {}, `${label} `, select([['*', 'Все'], ...options], current, {
        id: `filter-${name}-${field}`,
        onchange: (event) => {
          chosen[field] = event.target.value;
          app.render();
        },
      }));
    }));
  }

  function filtered(name, list) {
    const chosen = Object.entries(app.filters[name] || {}).filter(([, value]) => value !== '*');
    return list.filter((item) => chosen.every(([field, value]) => item[field] === value));
  }

  const stageFilter = ['stageId', 'Этап', optionsOf('tasks', 'stageId')];
  const byDate = (field, down = false) => (a, b) => {
    const order = a[field] === b[field] ? 0 : (a[field] || '9999') < (b[field] || '9999') ? -1 : 1;
    return down ? -order : order;
  };

  // Лист для печати: один документ вместо всей страницы.
  async function printSheet(...nodes) {
    const sheet = document.getElementById('sheet');
    sheet.replaceChildren(...nodes.filter(Boolean));
    await ui.ready(sheet);
    document.body.dataset.print = 'sheet';
    root.print();
  }

  const signature = (label) => el('p', { class: 'signature' }, `${label}: ____________________ / ____________________ /   «___» ____________ 20___ г.`);

  // Переход к разделу и, если задана, к записи.
  const go = (tab, kind = '', id = '') => {
    app.filters[tab] = {};
    const hash = `#${tab}${id ? `/${kind}/${id}` : ''}`;
    if (location.hash === hash) app.route();
    else location.hash = hash;
  };

  root.Rem.core = {
    app, today, newId, deviceGet, deviceSet, AUTHOR_KEY, EXPORT_KEY,
    showDate, showMoney, showNumber, showSum, showSums, showDays, notify, commit, change, save, quietly, undoButton,
    refTitle, openNew, openEdit, addButton, editButton, deleteButton, statusSelect, checkRow, seedButton,
    empty, fact, link, phone, card, cards, row, table, filterBar, filtered, stageFilter, byDate, printSheet, signature, go,
    stageTitle, optionTitle, STAGES,
  };
  root.Rem.views = {};
})(globalThis);
