// Состояние проекта, запись изменений и общие части разделов.
(function (root) {
  'use strict';

  const { STAGES, KINDS, FIELDS, isFixed, blank, checkRecord, stageTitle, optionsOf, optionTitle, titleOf } = root.Rem.model;
  const calc = root.Rem.calc;
  const { trimLog, changesBetween, keyOf } = root.Rem.merge;
  const ui = root.Rem.ui;
  const { el, button, iconButton, select, confirmDialog, recordDialog, fileButton } = ui;
  const storage = root.Rem.storage;
  const browserStorage = () => root.localStorage;
  const AUTHOR_KEY = 'rem-planner:author';
  const EXPORT_KEY = 'rem-planner:last-export';
  const SYNC_KEY = 'rem-planner:sync';
  const MAX_LOG_TEXT = 2000;

  const loaded = storage.load(browserStorage);
  // Всё, что меняется во время работы. filters живут до закрытия страницы.
  const app = { state: loaded.state, loadError: loaded.error, storedText: loaded.raw, render: () => {}, refresh: () => {}, filters: {}, limits: {}, target: '', printing: false };
  const notice = document.getElementById('notice');

  const today = () => calc.isoDate(new Date());
  // Время с поправкой на часы сервера, если он есть.
  const now = () => Date.now() + (meta().offset || 0);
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

  // Состояние обмена с сервером: чья база (epoch), что уже получено (cursor), что ещё не отправлено (dirty).
  // Читается каждый раз заново: его меняют и другие вкладки.
  function meta() {
    try {
      return { dirty: {}, ...JSON.parse(root.localStorage.getItem(SYNC_KEY) || '{}') };
    } catch {
      return { dirty: {} };
    }
  }
  const saveMeta = (changes) => root.localStorage.setItem(SYNC_KEY, JSON.stringify({ ...meta(), ...changes }));

  const showDate = (iso) => iso.split('-').reverse().join('.');
  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const showMonth = (key) => (key ? `${MONTHS[key.slice(5, 7) - 1]} ${key.slice(0, 4)}` : 'Без даты');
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

  // Сообщение внизу экрана. Ошибка висит, пока её не закроют или не сделают что-то ещё.
  let noticeTimer = 0;
  function notify(text, isError = false, action = null) {
    clearTimeout(noticeTimer);
    notice.classList.toggle('error', isError);
    if (!text) {
      notice.replaceChildren();
      return;
    }
    notice.replaceChildren(el('span', {}, text), ...(action ? [action] : []), iconButton('close', 'Закрыть сообщение', () => notify(''), { id: 'notice-close' }));
    if (!isError) noticeTimer = setTimeout(() => notify(''), action ? 15000 : 6000);
  }

  // --- Запись ---

  // Подхватывает запись другой вкладки, если событие о ней ещё не дошло (вкладка могла быть заморожена).
  // Вызывать перед любой правкой: иначе она затрёт записи той вкладки.
  function adopt() {
    const raw = browserStorage().getItem(storage.KEY);
    if (raw === null || raw === app.storedText) return;
    const fresh = storage.load(browserStorage);
    if (fresh.error) throw new Error(`Данные в другой вкладке записаны так, что здесь не читаются: ${fresh.error}. Обновите страницу.`);
    Object.assign(app, { state: fresh.state, storedText: fresh.raw });
  }

  // Новое состояние принимается, только если оно записалось.
  // remote — изменения пришли с сервера: отправлять их обратно не нужно, а строку уведомлений трогать незачем.
  function commit(next, { remote = false } = {}) {
    try {
      const { epoch, dirty } = meta();
      if (epoch && !remote) {
        const old = Object.fromEntries(changesBetween(next, app.state).map((change) => [keyOf(change), change.deleted ? change.updated : change.record.updated]));
        for (const change of changesBetween(app.state, next)) dirty[keyOf(change)] ??= old[keyOf(change)] || 0;
        saveMeta({ dirty });
      }
      app.storedText = storage.save(browserStorage, next);
    } catch {
      throw new Error('Не удалось сохранить: в хранилище браузера нет места или доступа. Изменение не принято. Сделайте копию в разделе «Данные» и освободите память устройства.');
    }
    app.state = next;
    app.loadError = '';
    if (remote) {
      app.refresh();
      return;
    }
    notify('');
    app.render();
    root.Rem.sync?.changed();
    askToKeep();
  }

  // Без этого браузер при нехватке места может стереть данные сам. Спрашиваем один раз, после первой записи.
  let asked = false;
  function askToKeep() {
    if (asked) return;
    asked = true;
    root.navigator.storage?.persist?.().catch(() => {});
  }

  // «Заменить» при импорте убирает записи без отметок об удалении: возвращаем то, чего после замены не стало.
  function restoreReplaced(previous, after, next) {
    const marks = new Set(after.deleted.map((mark) => `${mark.kind}/${mark.id}`));
    for (const kind of KINDS) {
      if (previous[kind] === after[kind]) continue;
      const left = new Set(after[kind].filter(({ updated }) => updated > 0).map(({ id }) => id));
      const current = new Map(next[kind].map((record) => [record.id, record]));
      for (const record of previous[kind]) {
        if (record.updated > 0 && !left.has(record.id) && !marks.has(`${kind}/${record.id}`) && !current.get(record.id)?.updated) current.set(record.id, record);
      }
      next[kind] = [...current.values()];
    }
    next.log = trimLog(next.log);
    const known = new Set(next.deleted.map((mark) => `${mark.kind}/${mark.id}`));
    next.deleted = [...next.deleted, ...previous.deleted.filter((mark) => !known.has(`${mark.kind}/${mark.id}`)
      && !next[mark.kind].some(({ id }) => id === mark.id))];
  }

  // Отменяет только то, что изменилось между previous и after: правки, пришедшие позже, остаются.
  function undo(previous, after) {
    adopt();
    const shared = Boolean(meta().epoch);
    const next = { ...app.state };
    const updated = now();
    for (const change of changesBetween(previous, after)) {
      const { kind } = change;
      const id = change.deleted ? change.id : change.record.id;
      if (kind === 'log') {
        if (!shared) next.log = next.log.filter((entry) => entry.id !== id);
        continue;
      }
      // Запись успели поправить ещё раз: отменять уже нечего.
      const mine = after[kind].find((item) => item.id === id);
      if (next[kind].some((item) => item.id === id && item.updated > (mine || change).updated)) continue;
      const was = previous[kind].find((item) => item.id === id);
      const mark = previous.deleted.find((item) => item.kind === kind && item.id === id);
      next.deleted = next.deleted.filter((item) => item.kind !== kind || item.id !== id);
      // На сервере и на втором устройстве отменяемое уже могло быть, поэтому отмена — тоже новая правка.
      const time = shared ? Math.max(updated, (next[kind].find((item) => item.id === id)?.updated || 0) + 1, (change.updated || 0) + 1) : 0;
      if (was) {
        const back = shared ? { ...was, updated: time } : was;
        next[kind] = next[kind].some((item) => item.id === id) ? next[kind].map((item) => (item.id === id ? back : item)) : [...next[kind], back];
      } else next[kind] = next[kind].filter((item) => item.id !== id);
      if (!was && shared) next.deleted = [...next.deleted, { kind, id, updated: time }];
      else if (mark && !was) next.deleted = [...next.deleted, mark];
    }
    if (!shared) restoreReplaced(previous, after, next);
    commit(next);
  }

  // Вызывать сразу после изменения, которое предлагаем отменить.
  function undoButton(previous) {
    const after = app.state;
    return button('Отменить', () => {
      try {
        undo(previous, after);
        notify('Отменено.');
      } catch (error) {
        notify(error.message, true);
      }
    }, { id: 'undo' });
  }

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
    if (kind === 'orders') {
      if (next.status === 'accepted') next.accepted ||= today();
      else if (before?.status === 'accepted' && !changed('accepted')) next.accepted = '';
    }
    return next;
  }

  // changes: { kind, id, record } — добавить или изменить; { kind, id, remove: true } — удалить.
  // Все изменения проходят одной записью: либо все, либо ни одного.
  // summary — одна строка истории вместо записи о каждом изменении (для заготовок).
  function change(changes, reason = '', summary = '') {
    adopt();
    const state = { ...app.state };
    const log = [];
    const time = now();
    const by = (deviceGet(AUTHOR_KEY) || meta().user || '').slice(0, 200);
    let touched = false;
    for (const { kind, id, record, remove } of changes) {
      const before = state[kind].find((item) => item.id === id);
      // Удалённая запись, которую вернули, тоже должна быть новее своего удаления.
      const mark = state.deleted.find((item) => item.kind === kind && item.id === id);
      const updated = Math.max(time, ((before || mark)?.updated || 0) + 1);
      const note = (action, title, text) => log.push({
        id: newId(), updated, by, kind, record: id, action, title, text, reason,
      });
      if (remove) {
        state[kind] = state[kind].filter((item) => item.id !== id);
        state.deleted = [...state.deleted.filter((mark) => mark.kind !== kind || mark.id !== id), { kind, id, updated }];
        note('delete', titleOf(kind, before), '');
        touched = true;
        continue;
      }
      const { record: full, errors } = checkRecord(kind, { ...(before || blank(kind)), ...record });
      for (const { name, label } of FIELDS[kind]) if (errors[name]) throw new Error(`${label}: ${errors[name]}.`);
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
    if (summary) log.splice(0, log.length, { ...log[0], kind: 'settings', record: 'project', action: 'add', title: summary, text: '' });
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

  // Главное для быстрой записи на стройке; остальное — под «Ещё поля».
  const QUICK = {
    expenses: ['files', 'amount', 'title', 'category', 'date'],
    defects: ['files', 'title', 'severity', 'roomId', 'due'],
    tasks: ['title', 'due', 'assignee', 'stageId'],
    diary: ['title', 'files', 'date'],
    materials: ['title', 'qty', 'unit', 'due'],
  };

  // Черновик: телефон может закрыть вкладку, пока открыта камера, и введённое не должно пропасть.
  const DRAFT_KEY = 'rem-planner:draft';
  const dropDraft = () => deviceSet(DRAFT_KEY, '');
  function draft() {
    try {
      const saved = JSON.parse(deviceGet(DRAFT_KEY));
      const { record, errors } = checkRecord(saved.kind, saved.record);
      return { ...saved, record: { ...record, ...Object.fromEntries(Object.keys(errors).map((name) => [name, blank(saved.kind)[name]])) } };
    } catch {
      return null;
    }
  }

  function openNew(kind, title, initial = {}, { quick = false, restored = null } = {}) {
    // Повторное сохранение того же черновика не должно создать вторую запись.
    const id = restored?.id || newId();
    recordDialog(FIELDS[kind], title, blank(kind, initial), (record) => change([{ kind, id, record }]), {
      quick: quick ? QUICK[kind] : null,
      onInput: (record) => deviceSet(DRAFT_KEY, JSON.stringify({ kind, title, quick, id, record })),
      onClose: () => {
        dropDraft();
        app.render();
      },
    });
  }

  // preset — значения, которые окно предлагает сразу (например, сегодняшняя дата проверки).
  function openEdit(kind, item, title = 'Изменить', preset = {}) {
    const remove = isFixed(kind, item.id) ? null : iconButton('trash', 'Удалить', (event) => {
      event.target.closest('dialog').close();
      confirmDelete(kind, item);
    }, { text: 'Удалить', class: 'icon-button danger-text' });
    recordDialog(FIELDS[kind], title, { ...item, ...preset }, (record, reason) => {
      // Пишем только то, что изменил человек: пока окно было открыто, другие поля могли прийти со второго устройства.
      const edited = FIELDS[kind].filter(({ name }) => JSON.stringify(record[name]) !== JSON.stringify(item[name])).map(({ name }) => [name, record[name]]);
      adopt();
      const exists = app.state[kind].some(({ id }) => id === item.id);
      save(kind, item.id, exists ? Object.fromEntries(edited) : record, reason);
    }, { askReason: REASON_KINDS.includes(kind), extra: remove });
  }

  const addButton = (kind, text, title, initial = () => ({}), id = `add-${kind}`, options = {}) =>
    iconButton('plus', text, () => openNew(kind, title, initial(), options), { id, class: 'icon-button primary', text });

  const editButton = (kind, item, title) => iconButton('edit', 'Изменить', () => openEdit(kind, item, title), { id: `edit-${kind}-${item.id}` });

  function confirmDelete(kind, item) {
    confirmDialog('Удалить запись?', titleOf(kind, item), 'Удалить', () => {
      const previous = app.state;
      change([{ kind, id: item.id, remove: true }]);
      notify('Запись удалена.', false, undoButton(previous));
    });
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
    el('label', { class: 'check' }, checkbox(kind, item), item.title), editButton(kind, item, 'Изменить пункт'));

  // Добавляет заготовки, которых ещё нет и которые не удаляли.
  function seedButton(kind, items, text, id = `seed-${kind}`) {
    const missing = items.filter((item) => !app.state[kind].some((record) => record.id === item.id)
      && !app.state.deleted.some((mark) => mark.kind === kind && mark.id === item.id));
    if (!missing.length) return null;
    return button(text, () => quietly(() => change(missing.map(({ id: seedId, ...record }) => ({ kind, id: seedId, record })), '', text)), { id });
  }

  // --- Общий вид ---

  const empty = (text) => el('p', { class: 'muted' }, text);
  // Пустой раздел: что здесь будет и с чего начать.
  const blankState = (iconName, title, text, ...actions) => el('div', { class: 'blank' }, ui.icon(iconName), el('p', { class: 'card-title' }, title),
    text ? el('p', { class: 'muted' }, text) : null, actions.filter(Boolean).length ? el('div', { class: 'actions' }, ...actions) : null);
  // Пояснение, которое нужно один раз: свёрнуто, чтобы не занимать экран.
  const hint = (title, ...texts) => el('details', { class: 'hint' }, el('summary', {}, title), ...texts.map((text) => el('p', {}, text)));
  const badge = (text, tone = '') => el('span', { class: `badge ${tone}` }, text);
  const fact = (label, value) => (value ? el('p', { class: 'fact' }, el('b', {}, `${label}: `), value) : null);
  const link = (url, text = 'Открыть ссылку') => (url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : null);
  const phone = (number) => {
    const digits = number.replace(/[^\d+]/g, '');
    return digits ? el('a', { href: `tel:${digits}` }, number) : number;
  };
  const gallery = (kind, item) => (item.files.length
    ? el('div', { class: 'thumbs' }, ...item.files.map((file) => fileButton(file, `file-${kind}-${item.id}`))) : null);

  // value — главное число записи справа от названия; badges — короткие отметки под ним.
  function card(kind, item, details, controls, modifier = '', { value = '', badges = [] } = {}) {
    const buttons = controls.filter(Boolean);
    const slim = buttons.length === 1;
    return el('li', { class: `card ${slim ? 'slim' : ''} ${modifier}`, id: `card-${kind}-${item.id}`, tabindex: -1 },
      el('div', { class: 'card-body' },
        el('div', { class: 'card-head' }, el('p', { class: 'card-title' }, titleOf(kind, item)), value ? el('p', { class: 'card-value' }, value) : null),
        badges.some(Boolean) ? el('div', { class: 'badges' }, ...badges) : null,
        el('div', { class: 'facts' }, ...details), item.files ? gallery(kind, item) : null),
      el('div', { class: 'actions' }, ...buttons));
  }

  const cards = (list) => el('ul', { class: 'cards' }, ...list);

  // Длинный список по частям. Печать и переход к записи показывают столько, сколько нужно.
  const PAGE = 40;
  function paged(name, list, renderList) {
    const target = list.findIndex((item) => item.id === app.target);
    const limit = app.printing ? list.length : Math.max(app.limits[name] || PAGE, target + 1);
    return [...[renderList(list.slice(0, limit))].flat(), list.length > limit ? button(`Показать ещё ${Math.min(PAGE * 2, list.length - limit)} из ${list.length - limit}`, () => {
      app.limits[name] = limit + PAGE * 2;
      app.render();
    }, { id: `more-${name}`, class: 'wide-button' }) : null];
  }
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
          delete app.limits[name];
          app.render();
        },
      }));
    }));
  }

  function filtered(name, list) {
    // В печати всего проекта отбор, оставшийся на экране, незаметно выбросил бы записи.
    if (app.printing === 'all') return list;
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
    app, today, now, newId, deviceGet, deviceSet, meta, saveMeta, adopt, AUTHOR_KEY, EXPORT_KEY,
    showDate, showMonth, showMoney, showNumber, showSum, showSums, showDays, notify, commit, change, save, quietly, undoButton,
    refTitle, describe, draft, dropDraft, openNew, openEdit, addButton, editButton, statusSelect, checkRow, seedButton,
    empty, blankState, hint, badge, fact, link, phone, card, cards, paged, row, table, filterBar, filtered, stageFilter, byDate, printSheet, signature, go,
    stageTitle, optionTitle, STAGES,
  };
  root.Rem.views = {};
})(globalThis);
