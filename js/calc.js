// Расчёты по данным. Деньги складываются в копейках, чтобы не копить ошибку округления.
(function (root) {
  'use strict';

  const toCents = (value) => Math.round(value * 100);

  // Дата по местному времени, а не по UTC.
  function isoDate(date) {
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function isOverdue(task, today) {
    return task.due !== '' && task.status !== 'done' && task.due < today;
  }

  // percent = null, если задач нет. Округление вниз: 100% только когда готово всё.
  function progress(tasks, today) {
    const total = tasks.length;
    const done = tasks.filter((task) => task.status === 'done').length;
    return {
      total,
      done,
      percent: total === 0 ? null : Math.floor((done * 100) / total),
      overdue: tasks.filter((task) => isOverdue(task, today)).length,
    };
  }

  // diff > 0 — перерасход. percent = null, если план нулевой.
  function sumItems(items) {
    const plan = items.reduce((sum, item) => sum + toCents(item.plan), 0);
    const actual = items.reduce((sum, item) => sum + toCents(item.actual), 0);
    return {
      plan: plan / 100,
      actual: actual / 100,
      diff: (actual - plan) / 100,
      percent: plan === 0 ? null : Math.round((actual * 100) / plan),
    };
  }

  // Отдельная строка на каждую валюту: суммы разных валют не складываются.
  function totalsByCurrency(items, currencies) {
    return currencies
      .map((currency) => ({ currency, items: items.filter((item) => item.currency === currency) }))
      .filter((group) => group.items.length > 0)
      .map((group) => ({ currency: group.currency, ...sumItems(group.items) }));
  }

  function totalsByStage(items, stages, currencies) {
    return stages.flatMap((stage) =>
      totalsByCurrency(items.filter((item) => item.stageId === stage.id), currencies)
        .map((total) => ({ stageId: stage.id, ...total })));
  }

  const fromCents = (value) => Math.round(value) / 100;
  // Половина копейки округляется вверх: 1,005 × 1 в двоичном счёте чуть меньше, поэтому лишние знаки убираем до округления.
  const times = (a, b) => fromCents(Number((a * b * 100).toPrecision(14)));
  const byId = (list) => new Map(list.map((record) => [record.id, record]));

  function addDays(iso, days) {
    const date = new Date(`${iso}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  const dayNumber = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86400000;

  // --- Зависимости ---

  // Предшественники, которые ещё не выполнены. Ссылки на удалённые записи не мешают.
  function waitingFor(record, list, isDone) {
    const index = byId(list);
    return record.after.map((id) => index.get(id)).filter((item) => item && !isDone(item));
  }

  const waitingTasks = (task, tasks) => waitingFor(task, tasks, (item) => item.status === 'done');

  // Приведёт ли новый список предшественников к замкнутому кругу.
  function makesCycle(list, id, after) {
    const index = byId(list);
    const seen = new Set();
    const queue = [...after];
    while (queue.length) {
      const next = queue.pop();
      if (next === id) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(index.get(next)?.after || []));
    }
    return false;
  }

  // Этапы, которые по плану начинаются раньше, чем закончится предшественник.
  function stageConflicts(stages) {
    const index = byId(stages);
    return stages.filter((stage) => stage.need === 'yes' && stage.start).flatMap((stage) => stage.after
      .map((id) => index.get(id))
      .filter((before) => before && before.need === 'yes' && before.end && before.end >= stage.start)
      .map((before) => ({ id: stage.id, before: before.id })));
  }

  // --- Этапы ---

  function stagePercent(stage, tasks) {
    if (stage.closed) return 100;
    if (stage.percent !== null) return stage.percent;
    return progress(tasks.filter((task) => task.stageId === stage.id), '').percent;
  }

  // Среднее по нужным этапам, вес одинаковый.
  function projectPercent(state) {
    const stages = state.stages.filter((stage) => stage.need === 'yes');
    if (!stages.length) return 0;
    return Math.floor(stages.reduce((sum, stage) => sum + (stagePercent(stage, state.tasks) || 0), 0) / stages.length);
  }

  // Что мешает закрыть этап. Пустой список — можно закрывать.
  function closeProblems(state, stageId) {
    const of = (kind) => state[kind].filter((record) => record.stageId === stageId);
    const count = (list, label) => (list.length ? [`${label}: ${list.length}`] : []);
    return [
      ...count(of('tasks').filter((task) => task.status !== 'done'), 'не готовы задачи'),
      ...count(of('criteria').filter((item) => item.status !== 'yes'), 'не выполнены критерии приёмки'),
      ...count(of('checks').filter((check) => !check.date), 'не проверены скрытые работы'),
      ...count(of('defects').filter((defect) => ['open', 'doing'].includes(defect.status)
        && ['blocker', 'high'].includes(defect.severity)), 'не устранены блокирующие и высокие дефекты'),
    ];
  }

  // Бетон и кладка с ноября по март: нужен прогрев и контроль температуры.
  function coldStages(stages) {
    return stages.filter((stage) => {
      if (!['foundation', 'basement', 'frame'].includes(stage.id) || stage.need !== 'yes' || stage.closed) return false;
      if (!stage.start || !stage.end || stage.end < stage.start) return false;
      for (let day = `${stage.start.slice(0, 7)}-01`; day <= stage.end; day = addDays(`${day.slice(0, 7)}-28`, 4).slice(0, 7) + '-01') {
        if ([11, 12, 1, 2, 3].includes(Number(day.slice(5, 7)))) return true;
      }
      return false;
    });
  }

  // --- Деньги ---

  const ratesOf = (state) => ({ BYN: 1, USD: state.settings[0].rateUsd, EUR: state.settings[0].rateEur });

  // null, если курс не задан.
  function convert(amount, from, to, rates) {
    if (from === to) return amount;
    if (!rates[from] || !rates[to]) return null;
    return times(amount, rates[from] / rates[to]);
  }

  // План и факт одним списком. Расход, привязанный к статье, идёт в её факт в валюте статьи;
  // без статьи или без курса он остаётся отдельной строкой в своей валюте.
  function moneyRows(state) {
    const rates = ratesOf(state);
    const rows = state.budget.map((item) => ({ ...item }));
    const index = byId(rows);
    const loose = [];
    for (const expense of state.expenses) {
      const item = index.get(expense.budgetId);
      const amount = item ? convert(expense.amount, expense.currency, item.currency, rates) : null;
      if (amount === null) {
        loose.push({
          id: '', title: expense.title, stageId: item ? item.stageId : expense.stageId,
          category: item ? item.category : expense.category, currency: expense.currency, plan: 0, actual: expense.amount,
          budgetId: item ? item.id : '',
        });
      } else item.actual = fromCents(toCents(item.actual) + toCents(amount));
    }
    return [...rows, ...loose];
  }

  // Закрытые и ненужные этапы стоят столько, сколько потрачено; остальные — большее из плана и факта.
  function forecast(state, currencies) {
    const final = new Set(state.stages.filter((stage) => stage.closed || stage.need === 'no').map(({ id }) => id));
    const rows = moneyRows(state);
    return currencies.map((currency) => ({
      currency,
      amount: fromCents(rows.filter((row) => row.currency === currency)
        .reduce((sum, row) => sum + toCents(final.has(row.stageId) ? row.actual : Math.max(row.plan, row.actual)), 0)),
    })).filter(({ amount }) => amount > 0);
  }

  // Общая сумма в BYN или null, если для какой-то валюты нет курса.
  function totalInByn(list, rates) {
    let cents = 0;
    for (const { amount, currency } of list) {
      const value = convert(amount, currency, 'BYN', rates);
      if (value === null) return null;
      cents += toCents(value);
    }
    return fromCents(cents);
  }

  function sumByCurrency(list, currencies) {
    return currencies.map((currency) => ({
      currency,
      amount: fromCents(list.filter((item) => item.currency === currency)
        .reduce((sum, item) => sum + toCents(item.amount), 0)),
    })).filter(({ amount }) => amount > 0);
  }

  // Месяцы подряд, включая пустые, чтобы на графике были видны перерывы.
  function expensesByMonth(expenses, currency) {
    const list = expenses.filter((item) => item.currency === currency && item.date);
    if (!list.length) return [];
    const months = list.map((item) => item.date.slice(0, 7)).sort();
    const result = [];
    for (let month = months[0]; month <= months.at(-1); month = addDays(`${month}-28`, 4).slice(0, 7)) {
      const [total] = sumByCurrency(list.filter((item) => item.date.startsWith(month)), [currency]);
      result.push({ month, amount: total ? total.amount : 0 });
      if (result.length >= 600) break;
    }
    return result;
  }

  // Сколько ещё докупить и на какую сумму.
  function materialNeed(material) {
    const qty = Math.round(Math.max(0, material.qty - material.bought) * 1000) / 1000;
    return { qty, amount: times(qty, material.price) };
  }

  function materialRest(material) {
    return Math.round((material.bought - material.used) * 1000) / 1000;
  }

  // Не куплено ничего или куплена только часть: остаток ещё предстоит оплатить.
  const isToBuy = (item) => item.status === 'need' || (item.status === 'stock' && item.bought > 0 && item.bought < item.qty);

  // Ближайшие траты по датам: неоплаченные платежи и материалы, которые ещё не заказаны.
  function cashPlan(state) {
    const last = '9999-99-99';
    return [
      ...state.payments.filter((item) => item.status === 'planned').map((item) =>
        ({ kind: 'payments', id: item.id, date: item.due, title: item.title, amount: item.amount, currency: item.currency })),
      ...state.materials.filter((item) => isToBuy(item) && materialNeed(item).amount > 0).map((item) =>
        ({ kind: 'materials', id: item.id, date: item.due, title: item.title, amount: materialNeed(item).amount, currency: item.currency })),
    ].sort((a, b) => ((a.date || last) < (b.date || last) ? -1 : 1));
  }

  // Наряд: стоимость, оплачено по журналу и остаток. Валюты без курса возвращаются отдельно.
  function orderMoney(order, state) {
    const rates = ratesOf(state);
    const total = times(order.qty, order.rate);
    let paid = 0;
    const other = [];
    for (const expense of state.expenses.filter((item) => item.orderId === order.id)) {
      const amount = convert(expense.amount, expense.currency, order.currency, rates);
      if (amount === null) other.push(expense);
      else paid += toCents(amount);
    }
    return { total, paid: fromCents(paid), rest: fromCents(toCents(total) - paid), other };
  }

  // --- Сроки ---

  function deadlines(state) {
    const list = [];
    const add = (kind, record, date, what, title = record.title) => {
      if (date) list.push({ kind, id: record.id, date, what, title });
    };
    for (const stage of state.stages) {
      if (stage.need === 'yes' && !stage.closed) add('stages', stage, stage.end, 'окончание этапа', root.Rem.model.stageTitle(stage.id));
    }
    for (const task of state.tasks) if (task.status !== 'done') add('tasks', task, task.due, 'задача');
    for (const doc of state.documents) {
      if (doc.status !== 'ready') add('documents', doc, doc.due, 'получить документ');
      add('documents', doc, doc.until, 'документ действует до');
    }
    for (const item of state.payments) if (item.status === 'planned') add('payments', item, item.due, 'платёж');
    for (const item of state.materials) if (isToBuy(item) || ['ordered', 'transit'].includes(item.status)) add('materials', item, item.due, 'нужен материал');
    for (const order of state.orders) if (order.status !== 'accepted') add('orders', order, order.due, 'срок наряда');
    for (const defect of state.defects) if (['open', 'doing'].includes(defect.status)) add('defects', defect, defect.due, 'устранить дефект');
    return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // --- Помещения и материалы ---

  function roomSizes(room) {
    const round = (value) => Math.round(value * 100) / 100;
    const perimeter = 2 * (room.w + room.h);
    return {
      floor: round(room.w * room.h),
      perimeter: round(perimeter),
      walls: round(Math.max(0, perimeter * room.height - room.openings)),
    };
  }

  const up = (value) => Math.max(0, Math.ceil(value - 1e-9));
  const reserve = { name: 'reserve', label: 'Запас, %', def: 5 };
  const wallArea = { name: 'area', label: 'Площадь за вычетом проёмов, м²', def: 0 };
  // Каждый расчёт возвращает строки { label, value, unit, title } — title есть у того, что можно добавить в материалы.
  const CALCULATORS = [
    {
      id: 'blocks', title: 'Блоки для стен', stageId: 'frame',
      fields: [wallArea, { name: 't', label: 'Толщина стены, мм', def: 400 }, { name: 'l', label: 'Длина блока, мм', def: 600 },
        { name: 'h', label: 'Высота блока, мм', def: 200 }, reserve],
      run: ({ area, t, l, h, reserve: r }) => {
        const pieces = (area / ((l / 1000) * (h / 1000))) * (1 + r / 100);
        return [{ label: 'Блоков', value: up(pieces), unit: 'шт.', title: `Блоки ${l}×${t}×${h}` },
          { label: 'Объём кладки', value: area * (t / 1000), unit: 'м³' }];
      },
    },
    {
      id: 'brick', title: 'Кирпич', stageId: 'frame',
      fields: [wallArea, { name: 't', label: 'Толщина стены, мм', def: 250 }, { name: 'l', label: 'Длина кирпича, мм', def: 250 },
        { name: 'w', label: 'Ширина, мм', def: 120 }, { name: 'h', label: 'Высота, мм', def: 65 }, { name: 'joint', label: 'Шов, мм', def: 10 }, reserve],
      run: ({ area, t, l, w, h, joint, reserve: r }) => {
        // Стена с учётом последнего шва по толщине: 250 мм — это 120 + 10 + 120.
        const pieces = (area * ((t + joint) / 1000)) / (((l + joint) * (w + joint) * (h + joint)) / 1e9);
        return [{ label: 'Кирпичей', value: up(pieces * (1 + r / 100)), unit: 'шт.', title: `Кирпич ${l}×${w}×${h}` }];
      },
    },
    {
      id: 'insulation', title: 'Утеплитель', stageId: 'facade',
      fields: [wallArea, { name: 't', label: 'Общая толщина, мм', def: 150 }, { name: 'pack', label: 'Объём упаковки, м³', def: 0.432 }, reserve],
      run: ({ area, t, pack, reserve: r }) => {
        const volume = area * (t / 1000) * (1 + r / 100);
        return [{ label: 'Объём', value: volume, unit: 'м³' }, { label: 'Упаковок', value: up(volume / pack), unit: 'уп.', title: `Утеплитель ${t} мм` }];
      },
    },
    {
      id: 'concrete', title: 'Бетон: плита, лента, стяжка', stageId: 'foundation',
      fields: [{ name: 'l', label: 'Длина (для ленты — общая), м', def: 0 }, { name: 'w', label: 'Ширина, м', def: 0 },
        { name: 'h', label: 'Высота, м', def: 0.3 }, { name: 'mixer', label: 'Объём миксера, м³', def: 7 }, reserve],
      run: ({ l, w, h, mixer, reserve: r }) => {
        const volume = l * w * h * (1 + r / 100);
        return [{ label: 'Бетон', value: volume, unit: 'м³', title: 'Бетон' }, { label: 'Миксеров', value: up(volume / mixer), unit: 'рейс.' }];
      },
    },
    {
      id: 'finish', title: 'Плитка, ламинат, краска', stageId: 'finish',
      fields: [{ name: 'area', label: 'Площадь, м²', def: 0 }, { name: 'pack', label: 'Хватает упаковки на, м²', def: 2 }, { ...reserve, def: 10 }],
      run: ({ area, pack, reserve: r }) => [
        { label: 'С запасом', value: area * (1 + r / 100), unit: 'м²' },
        { label: 'Упаковок', value: up((area * (1 + r / 100)) / pack), unit: 'уп.', title: 'Отделочный материал' }],
    },
    {
      id: 'trucks', title: 'Сколько машин', stageId: 'zero',
      fields: [{ name: 'volume', label: 'Объём материала, м³', def: 0 }, { name: 'density', label: 'Плотность, т/м³ (песок ≈ 1,6; щебень ≈ 1,4)', def: 1.6 },
        { name: 'body', label: 'Объём кузова, м³', def: 10 }, { name: 'load', label: 'Грузоподъёмность, т', def: 15 }],
      run: ({ volume, density, body, load }) => [
        { label: 'Масса', value: volume * density, unit: 'т' },
        { label: 'Рейсов', value: up(Math.max(volume / body, (volume * density) / load)), unit: 'рейс.', title: 'Доставка сыпучих' }],
    },
  ];

  // null, если размеры не дают результата (например, деление на ноль).
  function calculate(id, values) {
    const rows = CALCULATORS.find((item) => item.id === id).run(values)
      .map((row) => ({ ...row, value: Math.round(row.value * 1000) / 1000 }));
    return rows.every((row) => Number.isFinite(row.value)) ? rows : null;
  }

  root.Rem = root.Rem || {};
  root.Rem.calc = {
    isoDate, addDays, dayNumber, isOverdue, progress, sumItems, totalsByCurrency, totalsByStage,
    waitingTasks, makesCycle, stageConflicts, stagePercent, projectPercent, closeProblems, coldStages,
    ratesOf, convert, moneyRows, forecast, totalInByn, sumByCurrency, expensesByMonth, materialNeed, materialRest, isToBuy, cashPlan, orderMoney,
    deadlines, roomSizes, CALCULATORS, calculate,
  };
})(globalThis);
