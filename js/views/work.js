// Работы: этапы с задачами, сроки, скрытые работы, чек-листы.
(function (root) {
  'use strict';

  const { el, button, confirmDialog, download } = root.Rem.ui;
  const calc = root.Rem.calc;
  const seeds = root.Rem.seeds;
  const { LISTS } = root.Rem.model;
  const core = root.Rem.core;
  const { app, STAGES, today, showDate, stageTitle, empty, fact, card, cards, row, addButton, editButton, statusSelect } = core;

  const openStages = new Set();

  function taskCard(task) {
    const overdue = calc.isOverdue(task, today());
    const due = task.due ? showDate(task.due) + (overdue ? ' — просрочено' : '') : '';
    const waiting = calc.waitingTasks(task, app.state.tasks).map((item) => item.title).join('; ');
    return card('tasks', task, [fact('Исполнитель', task.assignee), fact('Начало', task.start && showDate(task.start)), fact('Срок', due),
      fact('Выполнена', task.doneOn && showDate(task.doneOn)), fact('Ждёт', task.status === 'done' ? '' : waiting),
      fact('Помещение', core.refTitle('rooms', task.roomId)), fact('Заметка', task.note)],
    [statusSelect('tasks', task), editButton('tasks', task, 'Изменить задачу')],
    overdue ? 'overdue' : task.status === 'done' ? 'done' : '');
  }

  function closeStage(stage) {
    const problems = calc.closeProblems(app.state, stage.id);
    if (problems.length) {
      root.Rem.ui.openDialog('Этап пока нельзя закрыть', [el('ul', {}, ...problems.map((text) => el('li', {}, text))),
        el('p', {}, 'Если пункт не относится к вашему дому, удалите его или отметьте выполненным с заметкой.')]);
      return;
    }
    core.quietly(() => core.save('stages', stage.id, { closed: today() }));
  }

  function stageBlock(stage) {
    const { state } = app;
    const id = stage.id;
    const tasks = state.tasks.filter((task) => task.stageId === id)
      // Готовое — в конец: открывают этап ради того, что ещё делать.
      .sort((a, b) => (a.status === 'done') - (b.status === 'done') || core.byDate('due')(a, b));
    const criteria = state.criteria.filter((item) => item.stageId === id);
    const { total, done, overdue } = calc.progress(tasks, today());
    const info = STAGES.find((item) => item.id === id);
    const percent = id ? calc.stagePercent(stage, state.tasks) : calc.progress(tasks, today()).percent;
    const how = !id || stage.closed || stage.percent === null ? '' : ', вручную';
    const label = stage.need === 'no' ? 'не нужен' : stage.closed ? `закрыт ${showDate(stage.closed)}`
      : percent === null ? 'нет задач' : `${percent}%${how}${total ? ` (${done} из ${total})` : ''}`;
    const dates = stage.start || stage.end ? `${stage.start ? showDate(stage.start) : '…'} — ${stage.end ? showDate(stage.end) : '…'}` : '';
    const key = id || 'none';
    const details = el('details', {
      class: `stage ${stage.need === 'no' ? 'off' : ''}`,
      id: id ? `card-stages-${id}` : undefined,
      open: openStages.has(key),
      ontoggle: () => {
        if (details.open) {
          openStages.add(key);
          fill();
        } else openStages.delete(key);
      },
    },
    el('summary', { id: `stage-${key}` },
      el('span', { class: 'stage-title' }, stageTitle(id)),
      overdue ? core.badge(`Просрочено: ${overdue}`, 'bad') : null,
      dates ? el('span', { class: 'muted' }, dates) : null,
      el('span', { class: 'muted' }, label),
      el('progress', { max: 100, value: percent || 0, 'aria-label': `Выполнение: ${stageTitle(id)}` })));
    // Содержимое свёрнутого этапа не строится: задач сотни, а открыт обычно один.
    const fill = () => {
      if (details.childElementCount === 1) details.append(...content().filter(Boolean));
    };
    const content = () => [info?.hint ? empty(info.hint) : null,
    fact('Заметка', stage.note),
    id ? fact('После этапов', stage.after.map(stageTitle).join(', ')) : null,
    ...core.paged(`tasks-${key}`, tasks, (part) => cards(part.map(taskCard))),
    id ? el('h3', {}, 'Критерии приёмки') : null,
    id && !criteria.length ? empty('Критериев пока нет.') : null,
    id ? el('ul', { class: 'check-list' }, ...criteria.map((item) => core.checkRow('criteria', item))) : null,
    row(addButton('tasks', 'Добавить задачу', 'Новая задача', () => ({ stageId: id }), `add-task-${key}`),
      id ? button('Добавить критерий', () => core.openNew('criteria', 'Новый критерий', { stageId: id }), { id: `add-criteria-${id}` }) : null,
      id ? core.seedButton('criteria', seeds.criteria.filter((item) => item.stageId === id), 'Типовые критерии', `seed-criteria-${id}`) : null,
      id ? button('Даты и настройки этапа', () => core.openEdit('stages', stage, stageTitle(id)), { id: `edit-stages-${id}` }) : null,
      !id || stage.need === 'no' ? null : stage.closed
        ? button('Открыть заново', () => core.quietly(() => core.save('stages', id, { closed: '' })), { id: `close-${id}` })
        : button('Закрыть этап', () => closeStage(stage), { id: `close-${id}` }))];
    if (openStages.has(key) || app.printing) fill();
    return details;
  }

  function renderStages() {
    const { state } = app;
    const all = calc.progress(state.tasks, today());
    const summary = all.total === 0
      ? 'Задач пока нет. Откройте этап и добавьте первую или создайте типовой план.'
      : `Готово задач: ${all.done} из ${all.total} (${all.percent}%). Просрочено: ${all.overdue}.`;
    const loose = state.tasks.some((task) => task.stageId === '');
    return [el('p', {}, summary),
      state.tasks.length ? null : row(button('Создать типовой план', root.Rem.views.home.createPlan, { id: 'stages-plan', class: 'primary' })),
      core.hint('Когда закрывается этап', 'Когда готовы его задачи, критерии приёмки и проверки скрытых работ и устранены серьёзные дефекты.'),
      ...state.stages.map(stageBlock),
      loose ? stageBlock({ id: '', need: 'yes', closed: '', percent: null, start: '', end: '', note: '', after: [] }) : null];
  }

  // Раскрывает этап, в котором лежит запись, перед переходом к ней.
  function reveal(kind, id) {
    const record = app.state[kind]?.find((item) => item.id === id);
    if (kind === 'stages') openStages.add(id);
    else if (record && ['tasks', 'criteria'].includes(kind)) openStages.add(record.stageId || 'none');
  }

  // --- Сроки ---

  function gantt() {
    const planned = app.state.stages.filter((stage) => stage.need === 'yes' && (stage.start || stage.end))
      .map((stage) => ({ ...stage, from: stage.start || stage.end, to: stage.end || stage.start }));
    if (!planned.length) return empty('Задайте начало и окончание этапов, чтобы увидеть график.');
    const first = `${planned.map((stage) => stage.from).sort()[0].slice(0, 7)}-01`;
    const lastDay = planned.map((stage) => stage.to).sort().at(-1);
    const last = `${calc.addDays(`${lastDay.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;
    const days = calc.dayNumber(last) - calc.dayNumber(first);
    const at = (iso) => ((calc.dayNumber(iso) - calc.dayNumber(first)) * 100) / days;
    const months = [];
    for (let day = first; day < last; day = `${calc.addDays(`${day.slice(0, 7)}-28`, 4).slice(0, 7)}-01`) months.push(day);
    const step = Math.ceil(months.length / 8);
    const conflicts = new Set(calc.stageConflicts(app.state.stages).map(({ id }) => id));
    const now = today();
    // Положение задаётся через style у готового элемента: значения — только числа.
    const place = (node, styles) => Object.assign(node.style, styles) && node;
    const line = now >= first && now < last ? place(el('span', { class: 'gantt-now', title: 'Сегодня' }), { left: `${at(now)}%` }) : null;
    return el('div', { class: 'gantt', role: 'list', 'aria-label': 'График этапов' },
      el('div', { class: 'gantt-head', 'aria-hidden': 'true' }, ...months.filter((_, index) => index % step === 0)
        .map((day) => place(el('span', {}, `${day.slice(5, 7)}.${day.slice(2, 4)}`), { left: `${at(day)}%` }))),
      ...planned.map((stage) => {
        const percent = calc.stagePercent(stage, app.state.tasks) || 0;
        const late = !stage.closed && stage.to < now;
        const state = stage.closed ? 'закрыт' : `${percent}%${late ? ', просрочен' : ''}${conflicts.has(stage.id) ? ', раньше предшественника' : ''}`;
        const width = Math.max(1, at(calc.addDays(stage.to, 1)) - at(stage.from));
        return el('div', { class: 'gantt-row', role: 'listitem' },
          el('span', { class: 'gantt-label' }, stageTitle(stage.id),
            el('span', { class: 'muted' }, ` ${showDate(stage.from)} — ${showDate(stage.to)} · ${state}`)),
          el('div', { class: 'gantt-track' }, line && line.cloneNode(),
            place(button('', () => core.openEdit('stages', stage, stageTitle(stage.id)), {
              id: `gantt-${stage.id}`, title: `${stageTitle(stage.id)}: ${state}`,
              class: `gantt-bar ${stage.closed ? 'done' : ''} ${late || conflicts.has(stage.id) ? 'late' : ''}`,
              'aria-label': `Изменить этап «${stageTitle(stage.id)}»`,
            }), { left: `${at(stage.from)}%`, width: `${width}%`, backgroundSize: `${percent}% 100%` })));
      }));
  }

  function renderTimeline() {
    const { state } = app;
    const events = calc.deadlines(state);
    const months = [...new Set(events.map((event) => event.date.slice(0, 7)))];
    const undated = state.stages.filter((stage) => stage.need === 'yes' && !stage.closed && (!stage.start || !stage.end));
    const conflicts = calc.stageConflicts(state.stages);
    const cold = calc.coldStages(state.stages);
    const month = Number(today().slice(5, 7));
    return [
      gantt(),
      conflicts.length ? el('ul', { class: 'error' }, ...conflicts.map(({ id, before }) =>
        el('li', {}, `«${stageTitle(id)}» начинается раньше, чем закончится «${stageTitle(before)}».`))) : null,
      cold.length ? el('p', { class: 'error' }, `Ноябрь–март попадают в этапы: ${cold.map((stage) => stageTitle(stage.id)).join(', ')}. При температуре ниже +5 °C бетону и кладке нужны прогрев или добавки.`) : null,
      undated.length ? el('h3', {}, 'Этапы без дат') : null,
      undated.length ? row(...undated.map((stage) => button(stageTitle(stage.id), () => core.openEdit('stages', stage, stageTitle(stage.id)), { id: `dates-${stage.id}` }))) : null,
      el('h3', {}, 'Все сроки'),
      events.length ? row(button('Сохранить в календарь (.ics)', () =>
        download(root.Rem.exporter.ics(events), 'rem-planner-sroki.ics', 'text/calendar'), { id: 'export-ics' })) : empty('Сроков пока нет.'),
      events.length ? empty('Файл открывается в календаре телефона или компьютера; напоминание придёт в 9 утра накануне. После изменения сроков сохраните файл ещё раз.') : null,
      ...months.map((key) => {
        const list = events.filter((event) => event.date.startsWith(key));
        const late = list.filter((event) => event.date < today()).length;
        // Прошлое и два ближайших месяца открыты, дальние свёрнуты.
        return el('details', { class: 'month', open: Boolean(late) || key <= calc.addDays(today(), 31).slice(0, 7) },
          el('summary', { id: `month-${key}` }, el('b', {}, core.showMonth(key)), el('span', { class: 'muted' }, String(list.length)), late ? core.badge(`Просрочено: ${late}`, 'bad') : null),
          root.Rem.views.home.eventList(list, `date-${key}`));
      }),
      core.table('Сезонный календарь', ['Сезон', 'Месяцы', 'Что удобно делать'], seeds.SEASONS.map((season) => [
        season.title + (season.months.includes(month) ? ' — сейчас' : ''), season.label, season.text])),
    ];
  }

  // --- Скрытые работы ---

  function printCheck(check) {
    const line = (label, value) => el('p', {}, el('b', {}, `${label}: `), value || '____________________________');
    core.printSheet(el('h1', {}, 'Акт осмотра скрытых работ'),
      line('Объект', app.state.settings[0].title), line('Этап', stageTitle(check.stageId)), line('Работы', check.title),
      line('Дата осмотра', check.date && showDate(check.date)), line('Осмотр провёл', check.by), line('Результат и замечания', check.note),
      check.files.length ? el('div', { class: 'thumbs' }, ...check.files.map((file) => root.Rem.ui.fileButton(file, 'sheet'))) : null,
      el('p', {}, 'Закрывать конструкцию разрешено:  да ☐   нет ☐'),
      core.signature('Исполнитель'), core.signature('Заказчик'),
      el('p', { class: 'muted' }, 'Форма для собственного учёта. Установленную форму акта, если она нужна для вашего объекта, она не заменяет.'));
  }

  function renderChecks() {
    const { checks } = app.state;
    const done = checks.filter((check) => check.date).length;
    return [
      el('p', {}, `Проверено: ${done} из ${checks.length}. Зафиксируйте работы до того, как конструкцию закроют.`),
      row(addButton('checks', 'Добавить свою проверку', 'Новая проверка')),
      cards(checks.map((check) => {
        const edit = button(check.date ? 'Изменить' : 'Отметить',
          () => core.openEdit('checks', check, check.title, check.date ? {} : { date: today() }),
          { id: `edit-checks-${check.id}`, class: check.date ? '' : 'primary' });
        return card('checks', check, [
          fact('Этап', stageTitle(check.stageId)), fact('Проверил', check.by), fact('Заметка', check.note),
        ], [edit, button('Акт', () => printCheck(check), { id: `act-checks-${check.id}`, 'aria-label': `Печать акта: ${check.title}` })],
        check.date ? 'done' : '', { badges: [check.date ? core.badge(`Проверено ${showDate(check.date)}`, 'good') : core.badge('Не проверено')] });
      })),
    ];
  }

  // --- Чек-листы ---

  function renderLists() {
    const { lists } = app.state;
    return [row(addButton('lists', 'Добавить пункт', 'Новый пункт', () => ({ list: 'own' }))),
      ...LISTS.flatMap(([key, title]) => {
        const items = lists.filter((item) => item.list === key);
        const done = items.filter((item) => item.status === 'yes');
        return [el('h3', {}, `${title}${items.length ? `: ${done.length} из ${items.length}` : ''}`),
          items.length ? el('ul', { class: 'check-list' }, ...items.map((item) => core.checkRow('lists', item))) : empty('Пунктов пока нет.'),
          row(core.seedButton('lists', seeds.lists.filter((item) => item.list === key), 'Добавить типовые пункты', `seed-lists-${key}`),
            done.length ? button('Снять отметки', () => confirmDialog('Снять все отметки?', title, 'Снять', () =>
              core.change(done.map(({ id }) => ({ kind: 'lists', id, record: { status: 'no' } })))), { id: `reset-lists-${key}` }) : null)];
      })];
  }

  Object.assign(root.Rem.views, {
    stages: { render: renderStages, reveal }, timeline: { render: renderTimeline }, checks: { render: renderChecks }, lists: { render: renderLists },
  });
})(globalThis);
