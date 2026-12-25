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

  root.Rem = root.Rem || {};
  root.Rem.calc = { isoDate, isOverdue, progress, sumItems, totalsByCurrency, totalsByStage };
})(globalThis);
