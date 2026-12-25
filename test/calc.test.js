'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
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
