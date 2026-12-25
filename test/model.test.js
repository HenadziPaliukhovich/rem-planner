'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/model.js');

const { STAGES, HIDDEN_WORKS, emptyState, parseMoney, checkRecord, parseState } = globalThis.Rem.model;

const task = { id: 't1', title: 'Разметка', stageId: 'zero', assignee: '', due: '2030-05-01', status: 'todo' };
const item = { id: 'b1', title: 'Бетон', stageId: 'foundation', plan: 100.1, actual: 0, currency: 'BYN' };
const parse = (changes) => parseState(JSON.stringify({ ...emptyState(), ...changes }));

test('в проекте 10 этапов, скрытые работы привязаны к существующим', () => {
  assert.equal(STAGES.length, 10);
  assert.equal(HIDDEN_WORKS.length, 5);
  for (const work of HIDDEN_WORKS) assert.ok(STAGES.some(({ id }) => id === work.stageId));
});

test('экспорт и импорт возвращают те же данные', () => {
  const state = {
    ...emptyState(),
    tasks: [task],
    budget: [item],
    defects: [{ id: 'd1', title: '<b>Трещина</b>', location: 'Цоколь', assignee: '', date: '', severity: 'high', status: 'open' }],
    decisions: [{ id: 'r1', title: 'Плита', date: '2030-01-02', reason: 'Грунт\nслабый', alternatives: '', status: 'accepted' }],
  };
  state.checks[0] = { id: 'rebar', date: '2030-05-02', note: 'Шаг проверен' };
  assert.deepEqual(parseState(JSON.stringify(state, null, 2)), state);
});

test('негодные файлы отклоняются', () => {
  assert.throws(() => parseState('{'), /не JSON/);
  for (const text of ['null', '[]', '5']) assert.throws(() => parseState(text), /не данные/);
  assert.throws(() => parse({ version: 2 }), /версия/);
  assert.throws(() => parse({ tasks: undefined }), /«Задачи»: нужен список/);
  assert.throws(() => parse({ tasks: [null] }), /неверный формат/);
  assert.throws(() => parse({ tasks: [{ ...task, id: 'a b' }] }), /неверный id/);
  assert.throws(() => parse({ tasks: [task, task] }), /повторяется id/);
  assert.throws(() => parse({ checks: [{ id: 'other', date: '', note: '' }] }), /неизвестный пункт/);
});

test('негодные поля отклоняются с указанием записи и поля', () => {
  assert.throws(() => parse({ tasks: [task, { ...task, id: 't2', title: ' ' }] }), /запись 2, поле «Задача»/);
  assert.throws(() => parse({ tasks: [{ ...task, title: 'я'.repeat(201) }] }), /Не больше 200/);
  assert.throws(() => parse({ tasks: [{ ...task, stageId: 'constructor' }] }), /Недопустимое/);
  assert.throws(() => parse({ tasks: [{ ...task, due: '2030-02-30' }] }), /Неверная дата/);
  assert.throws(() => parse({ budget: [{ ...item, currency: 'XXX' }] }), /Недопустимое/);
  for (const plan of [-1, '100', null, 0.001, 1e12]) {
    assert.throws(() => parse({ budget: [{ ...item, plan }] }), /Нужна сумма/);
  }
});

test('лишние поля отбрасываются, недостающие пункты чек-листа добавляются', () => {
  const state = parse({ extra: 1, checks: [], tasks: [{ ...task, extra: 1 }] });
  assert.deepEqual(state, { ...emptyState(), tasks: [task] });
});

test('checkRecord обрезает пробелы и собирает ошибки', () => {
  const { record, errors } = checkRecord('tasks', { ...task, title: ' Разметка ', due: 'invalid' });
  assert.equal(record.title, 'Разметка');
  assert.deepEqual(Object.keys(errors), ['due']);
});

test('разбор суммы', () => {
  assert.equal(parseMoney('1 234,56'), 1234.56);
  assert.equal(parseMoney('1\u00a0000.5'), 1000.5);
  assert.equal(parseMoney(''), 0);
  for (const text of ['-1', '1,234', '1,2,3', '1e5', 'abc']) assert.ok(Number.isNaN(parseMoney(text)), text);
});
