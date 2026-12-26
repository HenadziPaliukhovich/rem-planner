// Сводка: что требует внимания сегодня.
(function (root) {
  'use strict';

  const { el, button } = root.Rem.ui;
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

  function eventList(events, idPrefix) {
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
    const unpriced = calc.totalInByn(calc.forecast(state, CURRENCIES), calc.ratesOf(state)) === null;
    if (unpriced) add('Есть суммы в валюте без курса: задайте курс, чтобы видеть общий итог', 'data');
    return list;
  }

  function backupText() {
    const last = core.deviceGet(core.EXPORT_KEY);
    if (!last) return 'Копия ещё не сохранялась. Данные есть только в этом браузере.';
    return `Последняя копия: ${showDate(last)} (${showDays(last)}).`;
  }

  function render() {
    const { state } = app;
    const now = today();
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
    const over = calc.totalsByCurrency(rows, CURRENCIES).some((total) => total.diff > 0);
    const defects = state.defects.filter((defect) => ['open', 'doing'].includes(defect.status)).length;
    const warn = warnings();
    const untouched = KINDS.every((kind) => state[kind].every((record) => record.updated === 0));
    return [
      untouched ? el('div', { class: 'panel' },
        el('h3', {}, 'С чего начать'),
        el('ol', {}, el('li', {}, 'Этапы: задайте даты и отметьте ненужные.'), el('li', {}, 'Документы: добавьте типовой список и сроки.'),
          el('li', {}, 'Бюджет: внесите статьи с планом, дальше записывайте расходы.'),
          el('li', {}, 'Данные: подпишите это устройство и сохраните первую копию.')),
        core.row(button('Открыть этапы', () => go('stages'), { class: 'primary', id: 'start-stages' }),
          button('Уже есть копия? Импортировать', () => document.getElementById('import').click(), { id: 'start-import' }))) : null,
      tiles([
        ['progress', 'Готовность дома', `${calc.projectPercent(state)}%`, `закрыто этапов: ${stages.filter((stage) => stage.closed).length} из ${stages.length}`, 'stages'],
        ['tasks', 'Задачи', `${tasks.done} из ${tasks.total}`, tasks.overdue ? `просрочено: ${tasks.overdue}` : 'просроченных нет', 'stages', tasks.overdue > 0],
        ['money', 'Потрачено', sums('actual'), `план: ${sums('plan')}`, 'budget', over],
        ['defects', 'Дефекты в работе', String(defects), `всего записано: ${state.defects.length}`, 'defects', defects > 0],
      ]),
      core.row(core.addButton('expenses', '+ Расход', 'Новый расход', () => ({ date: today() }), 'quick-expense'),
        core.addButton('diary', '+ Запись в дневник', 'Новая запись', () => ({ date: today() }), 'quick-diary'),
        core.addButton('tasks', '+ Задача', 'Новая задача', () => ({ stageId: '' }), 'quick-task'),
        core.addButton('defects', '+ Дефект', 'Новый дефект', () => ({ date: today(), severity: 'medium' }), 'quick-defect')),
      warn.length ? el('h3', {}, 'Требует внимания') : null,
      warn.length ? el('ul', { class: 'events warnings' }, ...warn) : null,
      late.length ? el('h3', {}, `Просрочено: ${late.length}`) : null,
      late.length ? eventList(late, 'late') : null,
      el('h3', {}, 'Ближайшие две недели'),
      next.length ? eventList(next, 'next') : empty('Сроков нет.'),
      empty(backupText()),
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

  root.Rem.views.home = { render, renderSearch, eventList };
})(globalThis);
