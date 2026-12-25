'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/model.js');
require('../js/merge.js');

const { emptyState, blank, parseState } = globalThis.Rem.model;
const { merge, trimLog } = globalThis.Rem.merge;

const task = (id, updated, title) => ({ id, updated, ...blank('tasks', { title }) });
const copy = (changes) => ({ ...emptyState(), ...changes });
const sorted = (state) => Object.fromEntries(Object.entries(state).map(([key, value]) =>
  [key, Array.isArray(value) ? [...value].sort((a, b) => (`${a.kind}${a.id}` < `${b.kind}${b.id}` ? -1 : 1)) : value]));

// Слияние в обе стороны даёт одно и то же.
function both(a, b) {
  const result = merge(a, b);
  assert.deepEqual(sorted(result.state), sorted(merge(b, a).state));
  assert.deepEqual(sorted(merge(result.state, b).state), sorted(result.state));
  assert.doesNotThrow(() => parseState(JSON.stringify(result.state)));
  return result;
}

test('записи с обеих сторон складываются, у общей побеждает более поздняя', () => {
  const { state, report } = both(copy({ tasks: [task('a', 10, 'старое'), task('b', 5, 'моё')] }), copy({ tasks: [task('a', 20, 'новое'), task('c', 7, 'чужое')] }));
  assert.deepEqual(state.tasks.map(({ title }) => title), ['новое', 'моё', 'чужое']);
  assert.deepEqual([report.added.length, report.updated.length, report.kept.length], [1, 1, 0]);
});

test('моё более позднее изменение остаётся и видно в отчёте', () => {
  const { state, report } = merge(copy({ tasks: [task('a', 30, 'моё')] }), copy({ tasks: [task('a', 20, 'чужое')] }));
  assert.equal(state.tasks[0].title, 'моё');
  assert.deepEqual(report.kept, [{ kind: 'tasks', title: 'моё' }]);
});

test('удаление переносится, но более поздняя правка его отменяет', () => {
  const deleted = [{ kind: 'tasks', id: 'a', updated: 15 }];
  const gone = both(copy({ tasks: [task('a', 10, 'x')] }), copy({ deleted }));
  assert.deepEqual([gone.state.tasks.length, gone.state.deleted.length, gone.report.removed.length], [0, 1, 1]);
  const alive = both(copy({ tasks: [task('a', 16, 'x')] }), copy({ deleted }));
  assert.deepEqual([alive.state.tasks.length, alive.state.deleted.length], [1, 0]);
});

test('одинаковое время: обе стороны выбирают одно и то же', () => {
  both(copy({ tasks: [task('a', 10, 'x')] }), copy({ tasks: [task('a', 10, 'y')] }));
});

test('нетронутые постоянные записи не перекрывают заполненные', () => {
  const filled = emptyState();
  filled.checks[2] = { ...filled.checks[2], updated: 1, date: '2030-01-01' };
  filled.settings[0] = { ...filled.settings[0], updated: 9, title: 'Дом' };
  const { state, report } = both(emptyState(), filled);
  assert.equal(state.checks[2].date, '2030-01-01');
  assert.equal(state.settings[0].title, 'Дом');
  assert.equal(report.updated.length, 2);
});

test('история объединяется без повторов и не растёт бесконечно', () => {
  const entry = (id, updated) => ({ id, updated, ...blank('log', { kind: 'tasks' }) });
  const { state, report } = both(copy({ log: [entry('a', 1), entry('b', 2)] }), copy({ log: [entry('b', 2), entry('c', 3)] }));
  assert.deepEqual(state.log.map(({ id }) => id), ['a', 'b', 'c']);
  assert.equal(report.added.length, 0);
  const long = trimLog(Array.from({ length: 3001 }, (_, index) => entry(`n${index}`, index)));
  assert.deepEqual([long.length, long[0].id], [3000, 'n1']);
});
