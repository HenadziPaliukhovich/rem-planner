// Экран приложения: показывает данные и сохраняет изменения.
(function (root) {
  'use strict';

  const { STAGES, HIDDEN_WORKS, CURRENCIES, FIELDS, KIND_TITLES, parseState } = root.Rem.model;
  const { isoDate, isOverdue, progress, sumItems, totalsByCurrency, totalsByStage } = root.Rem.calc;
  const { el, button, select, confirmDialog, recordDialog, download } = root.Rem.ui;
  const storage = root.Rem.storage;
  const browserStorage = () => root.localStorage;

  const TABS = [
    ['stages', 'Этапы', renderStages],
    ['checks', 'Скрытые работы', renderChecks],
    ['budget', 'Бюджет', renderBudget],
    ['defects', 'Дефекты', renderDefects],
    ['decisions', 'Решения', renderDecisions],
  ];

  const main = document.getElementById('main');
  const nav = document.getElementById('tabs');
  const notice = document.getElementById('notice');
  const fileInput = document.getElementById('import-file');

  let { state, error: loadError, raw: storedText } = storage.load(browserStorage);
  let activeTab = 'stages';
  const openStages = new Set();

  const today = () => isoDate(new Date());
  // randomUUID недоступен при открытии по http с телефона.
  const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const stageTitle = (id) => STAGES.find((stage) => stage.id === id).title;
  const optionsOf = (kind, name) => FIELDS[kind].find((field) => field.name === name).options;
  const optionTitle = (kind, name, value) => optionsOf(kind, name).find(([key]) => key === value)[1];
  const showDate = (iso) => iso.split('-').reverse().join('.');
  const showMoney = (value) => value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const showDiff = (value) => (value > 0 ? '+' : '') + showMoney(value);
  const showPercent = (value) => (value === null ? '—' : `${value}%`);

  function notify(text, isError = false) {
    notice.textContent = text;
    notice.classList.toggle('error', isError);
  }

  // Новое состояние принимается, только если оно записалось.
  function commit(next) {
    try {
      storage.save(browserStorage, next);
    } catch {
      throw new Error('Не удалось сохранить: нет места или доступа к хранилищу. Изменение не принято.');
    }
    state = next;
    loadError = '';
    notify('');
    render();
  }

  function saveRecord(kind, id, record) {
    const list = state[kind];
    const next = list.some((item) => item.id === id)
      ? list.map((item) => (item.id === id ? { ...item, ...record } : item))
      : [...list, { id, ...record }];
    commit({ ...state, [kind]: next });
  }

  function addButton(kind, text, title, initial, id = `add-${kind}`) {
    return button(text, () => recordDialog(kind, title, initial(), (record) => saveRecord(kind, newId(), record)),
      { id, class: 'primary' });
  }

  function editButton(kind, item, title) {
    return button('Изменить',
      () => recordDialog(kind, title, item, (record) => saveRecord(kind, item.id, record)),
      { id: `edit-${kind}-${item.id}` });
  }

  function deleteButton(kind, item) {
    return button('Удалить', () => confirmDialog('Удалить запись?', item.title, 'Удалить',
      () => commit({ ...state, [kind]: state[kind].filter(({ id }) => id !== item.id) })),
    { id: `delete-${kind}-${item.id}` });
  }

  function statusSelect(kind, item) {
    return select(optionsOf(kind, 'status'), item.status, {
      id: `status-${kind}-${item.id}`,
      'aria-label': `Статус: ${item.title}`,
      onchange: (event) => {
        try {
          saveRecord(kind, item.id, { status: event.target.value });
        } catch (error) {
          event.target.value = item.status;
          notify(error.message, true);
        }
      },
    });
  }

  const empty = (text) => el('p', { class: 'muted' }, text);
  const fact = (label, value) => (value ? el('p', { class: 'fact' }, el('b', {}, `${label}: `), value) : null);

  function card(title, details, controls, modifier = '') {
    return el('li', { class: `card ${modifier}` },
      el('div', { class: 'card-body' }, el('p', { class: 'card-title' }, title), ...details),
      el('div', { class: 'actions' }, ...controls));
  }

  function taskCard(task) {
    const overdue = isOverdue(task, today());
    const due = task.due ? showDate(task.due) + (overdue ? ' — просрочено' : '') : '';
    return card(task.title, [fact('Исполнитель', task.assignee), fact('Срок', due)],
      [statusSelect('tasks', task), editButton('tasks', task, 'Изменить задачу'), deleteButton('tasks', task)],
      overdue ? 'overdue' : '');
  }

  function renderStages() {
    const all = progress(state.tasks, today());
    const summary = all.total === 0
      ? 'Задач пока нет. Откройте этап и добавьте первую.'
      : `Готово задач: ${all.done} из ${all.total} (${all.percent}%). Просрочено: ${all.overdue}.`;
    return [el('p', {}, summary), ...STAGES.map((stage) => {
      const tasks = state.tasks.filter((task) => task.stageId === stage.id);
      const { percent, total, done, overdue } = progress(tasks, today());
      const label = `Выполнение: ${stage.title}`;
      return el('details', {
        class: 'stage',
        open: openStages.has(stage.id),
        ontoggle: (event) => (event.target.open ? openStages.add(stage.id) : openStages.delete(stage.id)),
      },
      el('summary', { id: `stage-${stage.id}` },
        el('span', { class: 'stage-title' }, stage.title),
        overdue ? el('span', { class: 'badge' }, `Просрочено: ${overdue}`) : null,
        el('span', { class: 'muted' }, total ? `${percent}% (${done} из ${total})` : 'нет задач'),
        el('progress', { max: 100, value: percent || 0, 'aria-label': label })),
      stage.hint ? empty(stage.hint) : null,
      el('ul', { class: 'cards' }, ...tasks.map(taskCard)),
      addButton('tasks', 'Добавить задачу', 'Новая задача',
        () => ({ title: '', stageId: stage.id, assignee: '', due: '', status: 'todo' }), `add-task-${stage.id}`));
    })];
  }

  function renderChecks() {
    const done = state.checks.filter((check) => check.date).length;
    return [
      el('p', {}, `Проверено: ${done} из ${HIDDEN_WORKS.length}. Зафиксируйте работы до того, как конструкцию закроют.`),
      el('ul', { class: 'cards' }, ...HIDDEN_WORKS.map((work) => {
        const check = state.checks.find(({ id }) => id === work.id);
        const edit = button(check.date ? 'Изменить' : 'Отметить',
          () => recordDialog('checks', work.title, { ...check, date: check.date || today() },
            (record) => saveRecord('checks', work.id, record)),
          { id: `edit-checks-${work.id}`, class: check.date ? '' : 'primary' });
        return card(work.title, [
          fact('Этап', stageTitle(work.stageId)),
          fact('Состояние', check.date ? `✓ проверено ${showDate(check.date)}` : 'не проверено'),
          fact('Заметка', check.note),
        ], [edit], check.date ? 'done' : '');
      })),
    ];
  }

  function table(caption, headers, rows) {
    return el('table', {},
      el('caption', {}, caption),
      el('thead', {}, el('tr', {}, ...headers.map((header) => el('th', { scope: 'col' }, header)))),
      el('tbody', {}, ...rows.map((cells) => el('tr', {},
        ...cells.map((cell, index) => el('td', { 'data-label': headers[index] }, cell))))));
  }

  const diffCell = (diff) => el('span', { class: diff > 0 ? 'over' : '' }, showDiff(diff));
  const totalCells = (total) =>
    [showMoney(total.plan), showMoney(total.actual), diffCell(total.diff), showPercent(total.percent)];

  function renderBudget() {
    const add = addButton('budget', 'Добавить статью', 'Новая статья бюджета',
      () => ({ title: '', stageId: STAGES[0].id, plan: 0, actual: 0, currency: CURRENCIES[0] }));
    const items = state.budget;
    if (items.length === 0) return [add, empty('Статей пока нет.')];
    const headers = ['План', 'Факт', 'Отклонение', 'Факт от плана'];
    return [
      add,
      empty('Отклонение = факт − план, плюс означает перерасход. Валюты не складываются и не пересчитываются.'),
      table('Итого по валютам', ['Валюта', ...headers],
        totalsByCurrency(items, CURRENCIES).map((total) => [total.currency, ...totalCells(total)])),
      table('По этапам', ['Этап', 'Валюта', ...headers],
        totalsByStage(items, STAGES, CURRENCIES)
          .map((total) => [stageTitle(total.stageId), total.currency, ...totalCells(total)])),
      el('h3', {}, 'Статьи'),
      el('ul', { class: 'cards' }, ...items.map((item) => card(item.title, [
        fact('Этап', stageTitle(item.stageId)),
        fact('План', `${showMoney(item.plan)} ${item.currency}`),
        fact('Факт', `${showMoney(item.actual)} ${item.currency}`),
        fact('Отклонение', `${showDiff(sumItems([item]).diff)} ${item.currency}`),
      ], [editButton('budget', item, 'Изменить статью'), deleteButton('budget', item)],
      item.actual > item.plan ? 'overdue' : ''))),
    ];
  }

  function renderDefects() {
    return [
      addButton('defects', 'Добавить дефект', 'Новый дефект',
        () => ({ title: '', location: '', assignee: '', date: today(), severity: 'medium', status: 'open' })),
      state.defects.length ? null : empty('Дефектов пока нет.'),
      el('ul', { class: 'cards' }, ...state.defects.map((defect) => card(defect.title, [
        fact('Критичность', optionTitle('defects', 'severity', defect.severity)),
        fact('Где', defect.location),
        fact('Ответственный', defect.assignee),
        fact('Обнаружен', defect.date && showDate(defect.date)),
      ], [statusSelect('defects', defect), editButton('defects', defect, 'Изменить дефект'),
        deleteButton('defects', defect)],
      defect.status === 'accepted' ? 'done' : ''))),
    ];
  }

  function renderDecisions() {
    return [
      addButton('decisions', 'Добавить решение', 'Новое решение',
        () => ({ title: '', date: today(), reason: '', alternatives: '', status: 'accepted' })),
      state.decisions.length ? null : empty('Решений пока нет.'),
      el('ul', { class: 'cards' }, ...state.decisions.map((decision) => card(decision.title, [
        fact('Когда', decision.date && showDate(decision.date)),
        fact('Почему', decision.reason),
        fact('Отклонённые альтернативы', decision.alternatives),
      ], [statusSelect('decisions', decision), editButton('decisions', decision, 'Изменить решение'),
        deleteButton('decisions', decision)]))),
    ];
  }

  // Пока сохранённые данные не читаются, правка закрыта, чтобы их не затереть.
  function renderRecovery() {
    const actions = storedText === null ? [] : [
      button('Скачать сохранённые данные', () => download(storedText, 'rem-planner-damaged.json'), { id: 'save-damaged' }),
      button('Начать заново', () => confirmDialog('Начать заново?',
        'Сохранённые данные будут удалены. Сначала скачайте их.', 'Удалить и начать', () => commit(state)),
      { id: 'start-over', class: 'danger' }),
    ];
    return el('section', { class: 'active' },
      el('h2', {}, 'Данные не открылись'),
      el('p', {}, `${loadError}. Ничего не изменено. Можно импортировать рабочую копию.`),
      el('div', { class: 'actions' }, ...actions));
  }

  function render() {
    const focusedId = document.activeElement?.id;
    const locked = loadError !== '';
    document.getElementById('export').disabled = locked;
    document.getElementById('print').disabled = locked;
    document.getElementById('print-date').textContent = `Отчёт на ${showDate(today())}`;
    nav.replaceChildren(...(locked ? [] : TABS.map(([id, title]) => button(title, () => {
      activeTab = id;
      render();
    }, { id: `tab-${id}`, 'aria-current': id === activeTab ? 'page' : undefined }))));
    main.replaceChildren(...(locked ? [renderRecovery()] : TABS.map(([id, title, content]) =>
      el('section', { id, class: id === activeTab ? 'active' : '' },
        el('h2', {}, title), ...content().filter((node) => node !== null)))));
    if (focusedId) document.getElementById(focusedId)?.focus();
  }

  async function importFile(file) {
    let next;
    try {
      next = parseState(await file.text());
    } catch (error) {
      notify(`Файл не импортирован: ${error.message}. Текущие данные не изменены.`, true);
      return;
    }
    const counts = ['tasks', 'budget', 'defects', 'decisions']
      .map((kind) => `${KIND_TITLES[kind].toLowerCase()} — ${next[kind].length}`).join(', ');
    confirmDialog('Заменить все данные?', `В файле: ${counts}. Текущие данные будут заменены.`, 'Заменить',
      () => {
        commit(next);
        notify('Данные импортированы.');
      });
  }

  document.getElementById('export').addEventListener('click', () =>
    download(JSON.stringify(state, null, 2), `rem-planner-${today()}.json`));
  document.getElementById('import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    if (file) importFile(file);
    fileInput.value = '';
  });
  document.getElementById('print').addEventListener('click', () => root.print());

  // При печати раскрываем все этапы, затем возвращаем как было.
  root.addEventListener('beforeprint', () => {
    for (const stage of main.querySelectorAll('details:not([open])')) {
      stage.dataset.closed = '';
      stage.open = true;
    }
  });
  root.addEventListener('afterprint', () => {
    for (const stage of main.querySelectorAll('details[data-closed]')) {
      delete stage.dataset.closed;
      stage.open = false;
    }
  });

  // Изменения из другой вкладки подхватываем сразу, чтобы вкладки не затирали друг друга.
  root.addEventListener('storage', (event) => {
    if (event.key !== storage.KEY && event.key !== null) return;
    ({ state, error: loadError, raw: storedText } = storage.load(browserStorage));
    render();
  });

  if (root.isSecureContext && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  render();
})(globalThis);
