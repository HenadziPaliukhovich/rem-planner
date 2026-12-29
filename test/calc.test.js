'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/model.js');
require('../js/calc.js');

const { isoDate, isOverdue, progress, sumItems, totalsByCurrency, totalsByStage } = globalThis.Rem.calc;
const today = '2030-06-15';

test('дата берётся по местному времени', () => {
  assert.equal(isoDate(new Date(2030, 0, 5, 0, 1)), '2030-01-05');
  assert.equal(isoDate(new Date(2030, 0, 5, 23, 59)), '2030-01-05');
});

test('просрочка: только прошедший срок незавершённой задачи', () => {
  assert.equal(isOverdue({ due: '2030-06-14', status: 'doing' }, today), true);
  assert.equal(isOverdue({ due: today, status: 'todo' }, today), false);
  assert.equal(isOverdue({ due: '2030-06-14', status: 'done' }, today), false);
  assert.equal(isOverdue({ due: '', status: 'todo' }, today), false);
});

test('процент выполнения', () => {
  assert.equal(progress([], today).percent, null);
  const tasks = [
    { due: '', status: 'done' },
    { due: '2030-01-01', status: 'todo' },
    { due: '', status: 'doing' },
  ];
  assert.deepEqual(progress(tasks, today), { total: 3, done: 1, percent: 33, overdue: 1 });
  const almost = Array.from({ length: 200 }, (_, i) => ({ due: '', status: i ? 'done' : 'todo' }));
  assert.equal(progress(almost, today).percent, 99);
});

test('суммы без ошибки округления, процент без деления на ноль', () => {
  assert.deepEqual(sumItems([{ plan: 0.1, actual: 0.3 }, { plan: 0.2, actual: 0.3 }]),
    { plan: 0.3, actual: 0.6, diff: 0.3, percent: 200 });
  assert.equal(sumItems([{ plan: 0, actual: 5 }]).percent, null);
});

test('валюты не смешиваются ни в общих итогах, ни по этапам', () => {
  const items = [
    { stageId: 'a', currency: 'BYN', plan: 100, actual: 150 },
    { stageId: 'a', currency: 'USD', plan: 100, actual: 50 },
    { stageId: 'b', currency: 'BYN', plan: 10, actual: 0 },
  ];
  const currencies = ['BYN', 'USD', 'EUR'];
  assert.deepEqual(totalsByCurrency(items, currencies), [
    { currency: 'BYN', plan: 110, actual: 150, diff: 40, percent: 136 },
    { currency: 'USD', plan: 100, actual: 50, diff: -50, percent: 50 },
  ]);
  assert.deepEqual(
    totalsByStage(items, [{ id: 'a' }, { id: 'b' }], currencies).map((t) => [t.stageId, t.currency, t.diff]),
    [['a', 'BYN', 50], ['a', 'USD', -50], ['b', 'BYN', -10]]);
});

const calc = globalThis.Rem.calc;
const { blank, emptyState, CURRENCIES } = globalThis.Rem.model;
const make = (kind, id, values) => ({ id, updated: 1, ...blank(kind, values) });
const project = (changes = {}) => ({ ...emptyState(), ...changes });
const stage = (id, values) => emptyState().stages.map((item) => (item.id === id ? { ...item, ...values } : item));

test('зависимости задач: ожидание, круг, ссылка на удалённую', () => {
  const a = make('tasks', 'a', { title: 'А', status: 'doing' });
  const b = make('tasks', 'b', { title: 'Б', after: ['a', 'gone'] });
  assert.deepEqual(calc.waitingTasks(b, [a, b]).map(({ id }) => id), ['a']);
  assert.deepEqual(calc.waitingTasks(b, [{ ...a, status: 'done' }, b]), []);
  assert.equal(calc.makesCycle([a, b], 'a', ['b']), true);
  assert.equal(calc.makesCycle([a, b], 'a', ['a']), true);
  assert.equal(calc.makesCycle([a, b], 'c', ['b']), false);
});

test('процент этапа: вручную, автоматически, закрытый; ненужные не считаются', () => {
  const tasks = [make('tasks', 'a', { stageId: 'zero', status: 'done' }), make('tasks', 'b', { stageId: 'zero' })];
  const [zero] = stage('zero', {});
  assert.equal(calc.stagePercent(zero, tasks), 50);
  assert.equal(calc.stagePercent({ ...zero, percent: 0 }, tasks), 0);
  assert.equal(calc.stagePercent({ ...zero, percent: 80, closed: '2030-01-01' }, tasks), 100);
  const stages = emptyState().stages.map((item, index) => ({ ...item, need: index < 2 ? 'yes' : 'no' }));
  assert.equal(calc.projectPercent(project({ stages, tasks })), 25);
});

test('этап закрывается только без открытых задач, критериев, проверок и серьёзных дефектов', () => {
  const state = project({
    tasks: [make('tasks', 'a', { stageId: 'foundation' })],
    criteria: [make('criteria', 'c', { stageId: 'foundation' })],
    defects: [make('defects', 'd', { stageId: 'foundation', severity: 'high' }), make('defects', 'e', { stageId: 'foundation', severity: 'low' })],
  });
  assert.deepEqual(calc.closeProblems(state, 'foundation').map((text) => text.slice(-1)), ['1', '1', '1', '1']);
  assert.deepEqual(calc.closeProblems(state, 'roof'), []);
});

test('план этапов: наложение на предшественника и холодные месяцы', () => {
  let { stages } = project();
  const set = (id, values) => { stages = stages.map((item) => (item.id === id ? { ...item, ...values } : item)); };
  set('zero', { start: '2030-04-01', end: '2030-04-30' });
  set('foundation', { start: '2030-04-30', end: '2030-10-31' });
  assert.deepEqual(calc.stageConflicts(stages), [{ id: 'foundation', before: 'zero' }]);
  assert.deepEqual(calc.coldStages(stages), []);
  set('foundation', { start: '2030-05-01', end: '2030-11-01' });
  assert.deepEqual(calc.stageConflicts(stages), []);
  assert.deepEqual(calc.coldStages(stages).map(({ id }) => id), ['foundation']);
});

test('расходы попадают в факт статьи, в том числе по курсу; без курса — отдельно', () => {
  const state = project({
    budget: [make('budget', 'b', { stageId: 'roof', plan: 100, actual: 10, currency: 'USD' })],
    expenses: [
      make('expenses', 'e1', { amount: 20, currency: 'USD', budgetId: 'b', stageId: 'zero' }),
      make('expenses', 'e2', { amount: 33, currency: 'BYN', budgetId: 'b' }),
      make('expenses', 'e3', { amount: 5, currency: 'BYN', stageId: 'zero' }),
    ],
  });
  const facts = () => calc.moneyRows(state).map((item) => [item.stageId, item.currency, item.plan, item.actual]);
  assert.deepEqual(facts(), [['roof', 'USD', 100, 30], ['roof', 'BYN', 0, 33], ['zero', 'BYN', 0, 5]]);
  state.settings[0].rateUsd = 3.3;
  assert.deepEqual(facts(), [['roof', 'USD', 100, 40], ['zero', 'BYN', 0, 5]]);
  assert.deepEqual(calc.forecast(state, CURRENCIES), [{ currency: 'BYN', amount: 5 }, { currency: 'USD', amount: 100 }]);
  state.stages = stage('roof', { closed: '2030-01-01' });
  assert.deepEqual(calc.forecast(state, CURRENCIES)[1], { currency: 'USD', amount: 40 });
  assert.equal(calc.totalInByn([{ amount: 10, currency: 'USD' }, { amount: 1, currency: 'BYN' }], calc.ratesOf(state)), 34);
  assert.equal(calc.totalInByn([{ amount: 10, currency: 'EUR' }], calc.ratesOf(state)), null);
});

test('месяцы графика идут подряд, через границу года', () => {
  const expense = (date, amount) => ({ date, amount, currency: 'BYN' });
  assert.deepEqual(calc.expensesByMonth([expense('2030-01-31', 0.1), expense('2029-11-05', 7), expense('2030-01-01', 0.2)], 'BYN'),
    [{ month: '2029-11', amount: 7 }, { month: '2029-12', amount: 0 }, { month: '2030-01', amount: 0.3 }]);
});

test('план платежей: неоплаченное и незаказанные материалы по датам', () => {
  const state = project({
    payments: [make('payments', 'p1', { title: 'Кран', amount: 5 }), make('payments', 'p2', { title: 'Окна', amount: 7, due: '2030-02-01' }),
      make('payments', 'p3', { amount: 9, status: 'paid' })],
    materials: [make('materials', 'm1', { title: 'Песок', qty: 10, bought: 4, price: 2, due: '2030-01-01' }), make('materials', 'm2', { qty: 10, price: 2, status: 'ordered' })],
  });
  assert.deepEqual(calc.cashPlan(state).map(({ id, amount }) => [id, amount]), [['m1', 12], ['p2', 7], ['p1', 5]]);
});

test('деньги по наряду', () => {
  const order = make('orders', 'o', { qty: 10, rate: 12.5 });
  const state = project({ expenses: [make('expenses', 'e', { orderId: 'o', amount: 25 }), make('expenses', 'x', { orderId: 'o', amount: 1, currency: 'EUR' })] });
  const { total, paid, rest, other } = calc.orderMoney(order, state);
  assert.deepEqual([total, paid, rest, other.length], [125, 25, 100, 1]);
});

test('половина копейки округляется вверх', () => {
  const need = (qty, price) => calc.materialNeed({ qty, bought: 0, price }).amount;
  assert.deepEqual([need(1.005, 1), need(1.115, 3), need(0.145, 10), need(12345.678, 9999.99)], [1.01, 3.35, 1.45, 123456656.54]);
});

test('сроки собираются из всех разделов и не включают выполненное', () => {
  const state = project({
    tasks: [make('tasks', 't', { due: '2030-03-01' }), make('tasks', 'x', { due: '2030-03-01', status: 'done' })],
    documents: [make('documents', 'd', { due: '2030-01-01', until: '2031-01-01', status: 'ready' })],
    stages: stage('roof', { end: '2030-02-01' }),
  });
  assert.deepEqual(calc.deadlines(state).map(({ kind, date }) => [kind, date]), [['stages', '2030-02-01'], ['tasks', '2030-03-01'], ['documents', '2031-01-01']]);
});

test('размеры помещения и калькуляторы', () => {
  assert.deepEqual(calc.roomSizes({ w: 4, h: 3.5, height: 2.7, openings: 3 }), { floor: 14, perimeter: 15, walls: 37.5 });
  const run = (id, values) => calc.calculate(id, { ...Object.fromEntries(calc.CALCULATORS.find((item) => item.id === id).fields.map((f) => [f.name, f.def])), ...values });
  assert.deepEqual(run('blocks', { area: 12, reserve: 0 }).map((item) => item.value), [100, 4.8]);
  assert.equal(run('blocks', { area: 0 })[0].value, 0);
  assert.ok(Object.is(run('blocks', { area: 0 })[0].value, 0));
  assert.equal(run('blocks', { area: 12, l: 0 }), null);
  // Стена в кирпич 250×120×65: около 103 шт. на м² (справочные 102 с округлением шва).
  assert.equal(run('brick', { area: 1, reserve: 0 })[0].value, 103);
  assert.deepEqual(run('concrete', { l: 10, w: 10, h: 0.3, reserve: 0 }).map((item) => item.value), [30, 5]);
  // Ограничивает грузоподъёмность, а не объём кузова.
  assert.deepEqual(run('trucks', { volume: 20, density: 1.6, body: 20, load: 10 }).map((item) => item.value), [32, 4]);
});

test('куплено не полностью: остаток есть в плане платежей и в сроках', () => {
  const state = project({ materials: [
    make('materials', 'part', { qty: 340, bought: 100, price: 5, due: '2030-01-01', status: 'stock' }),
    make('materials', 'all', { qty: 10, bought: 10, price: 5, due: '2030-01-01', status: 'stock' }),
    make('materials', 'own', { qty: 10, price: 5, due: '2030-01-01', status: 'stock' }),
  ] });
  assert.deepEqual(calc.cashPlan(state).map(({ id, amount }) => [id, amount]), [['part', 1200]]);
  assert.deepEqual(calc.deadlines(state).map(({ id }) => id), ['part']);
});
