// Деньги: бюджет, журнал расходов, план платежей.
(function (root) {
  'use strict';

  const { el, button, recordDialog, select, download } = root.Rem.ui;
  const calc = root.Rem.calc;
  const { CURRENCIES, CATEGORIES, FIELDS, blank } = root.Rem.model;
  const { csv } = root.Rem.exporter;
  const core = root.Rem.core;
  const { app, STAGES, today, showDate, showMoney, showSum, showSums, stageTitle, optionTitle, refTitle,
    empty, fact, card, cards, row, table, addButton, editButton } = core;

  const showDiff = (value) => (value > 0 ? '+' : '') + showMoney(value);
  const diffCell = (diff) => el('span', { class: diff > 0 ? 'over' : '' }, showDiff(diff));
  const totalCells = (total) =>
    [showMoney(total.plan), showMoney(total.actual), diffCell(total.diff), total.percent === null ? '—' : `${total.percent}%`];
  const HEADERS = ['План', 'Факт', 'Отклонение', 'Факт от плана'];

  function budgetCsv() {
    const { state } = app;
    const rows = calc.moneyRows(state);
    download(csv([['Статья', 'Этап', 'Категория', 'Валюта', 'План', 'Факт', 'Отклонение'],
      ...rows.map((item) => [item.title, stageTitle(item.stageId), optionTitle('budget', 'category', item.category), item.currency,
        item.plan, item.actual, calc.sumItems([item]).diff])]), `rem-planner-budget-${today()}.csv`, 'text/csv');
  }

  function renderBudget() {
    const { state } = app;
    const items = state.budget;
    const add = addButton('budget', 'Добавить статью', 'Новая статья бюджета');
    const rows = calc.moneyRows(state);
    if (rows.length === 0) return [core.blankState('money', 'Статей пока нет', 'Внесите план по статьям, а траты записывайте в «Расходах»: факт, отклонение и прогноз посчитаются сами.', add)];
    const rates = calc.ratesOf(state);
    const forecast = calc.forecast(state, CURRENCIES);
    const inByn = calc.totalInByn(forecast, rates);
    const loose = rows.filter((item) => item.id === '');
    const unconverted = loose.filter((item) => item.budgetId);
    return [
      row(add, button('Excel (.csv)', budgetCsv, { id: 'export-budget' })),
      el('div', { class: 'panel', id: 'forecast' }, el('span', { class: 'muted' }, 'Прогноз итоговой стоимости'),
        el('span', { class: 'big' }, forecast.length ? (inByn !== null ? `${showMoney(inByn)} BYN` : showSums(forecast)) : 'внесите план'),
        forecast.length > 1 && inByn !== null ? el('span', { class: 'muted' }, `${showSums(forecast)}, пересчитано по курсу`) : null),
      unconverted.length ? el('p', { class: 'error' }, `Расходы в валюте без курса не вошли в факт своих статей и показаны отдельной строкой: ${unconverted.map((item) => item.title).join(', ')}.`) : null,
      table('Итого по валютам', ['Валюта', ...HEADERS],
        calc.totalsByCurrency(rows, CURRENCIES).map((total) => [total.currency, ...totalCells(total)])),
      el('details', { class: 'fold' }, el('summary', { id: 'budget-stages' }, 'По этапам'), table('По этапам', ['Этап', 'Валюта', ...HEADERS],
        calc.totalsByStage(rows, [...STAGES, { id: '' }], CURRENCIES)
          .map((total) => [stageTitle(total.stageId), total.currency, ...totalCells(total)]))),
      el('details', { class: 'fold' }, el('summary', { id: 'budget-categories' }, 'По категориям'), table('По категориям', ['Категория', 'Валюта', ...HEADERS],
        CATEGORIES.flatMap(([key, title]) => calc.totalsByCurrency(rows.filter((item) => item.category === key), CURRENCIES)
          .map((total) => [title, total.currency, ...totalCells(total)])))),
      core.hint('Как считается', 'Прогноз: по закрытым этапам — факт, по остальным — большее из плана и факта каждой статьи, плюс траты без статьи.',
        'Отклонение = факт − план, плюс означает перерасход. Разные валюты показаны отдельно; расход, привязанный к статье в другой валюте, пересчитывается по курсу из раздела «Данные».'),
      el('h3', {}, 'Статьи'),
      items.length ? null : empty('Статей пока нет.'),
      cards(items.map((item) => {
        const current = rows.find(({ id }) => id === item.id);
        const over = item.plan > 0 && current.actual > item.plan;
        return card('budget', item, [
          item.plan ? el('progress', { max: item.plan, value: current.actual, class: over ? 'over' : '', 'aria-label': 'Израсходовано от плана' }) : null,
          fact('Этап', stageTitle(item.stageId)),
          fact('Категория', optionTitle('budget', 'category', item.category)),
          item.plan ? fact('План', `${showMoney(item.plan)} ${item.currency}`) : el('p', { class: 'fact' }, 'План не задан'),
          item.actual && item.actual !== current.actual ? fact('Из них помимо журнала', `${showMoney(item.actual)} ${item.currency}`) : null,
          item.plan && current.actual ? fact('Отклонение', `${showDiff(calc.sumItems([current]).diff)} ${item.currency}`) : null,
        ], [button('Записать расход', () => core.openNew('expenses', 'Новый расход', {
          title: item.title, date: today(), currency: item.currency, category: item.category, stageId: item.stageId, budgetId: item.id,
        }), { id: `spend-${item.id}` }), editButton('budget', item, 'Изменить статью')],
        over ? 'overdue' : '', { value: `${showMoney(current.actual)} ${item.currency}`, badges: [over ? core.badge('Перерасход', 'bad') : null] });
      })),
    ];
  }

  // --- Расходы ---

  // Столбики по месяцам: одна валюта, один ряд, значение подписано у каждого месяца.
  function chart(expenses) {
    const used = CURRENCIES.filter((currency) => expenses.some((item) => item.currency === currency));
    if (!used.length) return null;
    const chosen = used.includes(app.filters.chart) ? app.filters.chart : used[0];
    const months = calc.expensesByMonth(expenses, chosen);
    const max = Math.max(...months.map((item) => item.amount));
    return el('figure', { class: 'chart' },
      el('figcaption', {}, 'Расходы по месяцам, ', used.length > 1 ? select(used.map((c) => [c, c]), chosen, {
        id: 'chart-currency', 'aria-label': 'Валюта графика',
        onchange: (event) => {
          app.filters.chart = event.target.value;
          app.render();
        },
      }) : chosen),
      el('ul', {}, ...months.map(({ month, amount }) => {
        const bar = el('span', { class: 'bar' });
        bar.style.width = `${(amount * 100) / max}%`;
        return el('li', { title: `${month.slice(5)}.${month.slice(0, 4)}: ${showMoney(amount)} ${chosen}` },
          el('span', { class: 'chart-label' }, `${month.slice(5)}.${month.slice(0, 4)}`),
          el('span', { class: 'chart-track' }, bar), el('span', { class: 'chart-value' }, showMoney(amount)));
      })));
  }

  function expensesCsv(list) {
    download(csv([['Дата', 'За что', 'Сумма', 'Валюта', 'Категория', 'Этап', 'Статья', 'Кому', 'Наряд', 'Вид платежа', 'Заметка'],
      ...list.map((item) => [showDate(item.date), item.title, item.amount, item.currency, optionTitle('expenses', 'category', item.category),
        stageTitle(item.stageId), refTitle('budget', item.budgetId), refTitle('contacts', item.contactId), refTitle('orders', item.orderId),
        optionTitle('expenses', 'payment', item.payment), item.note])]), `rem-planner-expenses-${today()}.csv`, 'text/csv');
  }

  function renderExpenses() {
    const all = app.state.expenses;
    const add = addButton('expenses', 'Добавить расход', 'Новый расход', () => ({ date: today() }));
    if (!all.length) return [core.blankState('money', 'Расходов пока нет', 'Записывайте траты сразу: сумма и фото чека занимают меньше минуты.', add)];
    const people = app.state.contacts.map((item) => [item.id, item.title]);
    const list = core.filtered('expenses', all).sort(core.byDate('date', true));
    const monthTotal = (month) => calc.sumByCurrency(list.filter((item) => item.date.startsWith(month)), CURRENCIES);
    return [
      row(add, button('Excel (.csv)', () => expensesCsv(list), { id: 'export-expenses' })),
      core.filterBar('expenses', [core.stageFilter, ['category', 'Категория', CATEGORIES], ['contactId', 'Кому', people]]),
      el('p', {}, `Записей: ${list.length}. Всего: ${showSums(calc.sumByCurrency(list, CURRENCIES))}.`),
      chart(list),
      ...core.paged('expenses', list, (part) => [...new Set(part.map((item) => item.date.slice(0, 7)))].flatMap((month) => [
        el('h3', { class: 'month-title' }, core.showMonth(month), el('span', { class: 'muted' }, showSums(monthTotal(month)))),
        cards(part.filter((item) => item.date.startsWith(month)).map(expenseCard))])),
    ];
  }

  const expenseCard = (item) => card('expenses', item, [
    fact('Дата', showDate(item.date)),
    fact('Категория', optionTitle('expenses', 'category', item.category)),
    fact('Этап', item.stageId && stageTitle(item.stageId)),
    fact('Статья', refTitle('budget', item.budgetId)),
    fact('Кому', refTitle('contacts', item.contactId)),
    fact('Наряд', refTitle('orders', item.orderId)),
    fact('Вид', item.payment && optionTitle('expenses', 'payment', item.payment)),
    fact('Заметка', item.note),
  ], [editButton('expenses', item, 'Изменить расход')], '', { value: showSum(item) });

  // --- План платежей ---

  // Оплата записывается в журнал и одновременно закрывает плановый платёж.
  function pay(item) {
    const { title, amount, currency, category, stageId, budgetId, contactId, orderId, payment } = item;
    recordDialog(FIELDS.expenses, 'Оплата', blank('expenses', { title, amount, currency, category, stageId, budgetId, contactId, orderId, payment, date: today() }),
      (record) => core.change([{ kind: 'expenses', id: core.newId(), record }, { kind: 'payments', id: item.id, record: { status: 'paid' } }]),
      { submitText: 'Записать оплату' });
  }

  function renderPayments() {
    const { state } = app;
    const plan = calc.cashPlan(state);
    const rates = calc.ratesOf(state);
    const months = [...new Set(plan.map((item) => item.date.slice(0, 7)))];
    const upTo = [];
    const list = [...state.payments].sort((a, b) => (a.status === b.status ? core.byDate('due')(a, b) : a.status === 'planned' ? -1 : 1));
    return [
      row(addButton('payments', 'Запланировать платёж', 'Новый платёж')),
      plan.length ? table('Сколько денег нужно', ['Месяц', 'Нужно', 'С начала списка', 'Всего в BYN'], months.map((month) => {
        const part = plan.filter((item) => item.date.slice(0, 7) === month);
        upTo.push(...part);
        const total = calc.sumByCurrency(upTo, CURRENCIES);
        const byn = calc.totalInByn(total, rates);
        return [core.showMonth(month), showSums(calc.sumByCurrency(part, CURRENCIES)), showSums(total),
          byn === null ? 'нет курса' : showMoney(byn)];
      })) : core.blankState('money', 'Платежей пока нет', 'Запланируйте авансы и расчёты: будет видно, сколько денег нужно к какому месяцу.'),
      empty('Материалы, которые ещё не куплены или куплены не полностью, попадают сюда сами, если указаны количество и цена.'),
      cards(list.map((item) => card('payments', item, [
        fact('К дате', item.due && showDate(item.due)),
        fact('Кому', refTitle('contacts', item.contactId)),
        fact('Наряд', refTitle('orders', item.orderId)),
        fact('Вид', item.payment && optionTitle('payments', 'payment', item.payment)),
      ], [item.status === 'planned' ? button('Оплачено', () => pay(item), { id: `pay-${item.id}`, class: 'primary' }) : null,
        editButton('payments', item, 'Изменить платёж')],
      item.status === 'paid' ? 'done' : item.due && item.due < today() ? 'overdue' : '', { value: showSum(item), badges: [item.status === 'paid' ? core.badge('Оплачен', 'good') : null] }))),
    ];
  }

  Object.assign(root.Rem.views, { budget: { render: renderBudget }, expenses: { render: renderExpenses }, payments: { render: renderPayments } });
})(globalThis);
