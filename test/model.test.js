'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/model.js');
require('../js/calc.js');
require('../js/seeds.js');

const { STAGES, HIDDEN_WORKS, emptyState, blank, parseMoney, checkRecord, parseState } = globalThis.Rem.model;

const task = { id: 't1', title: 'Разметка', stageId: 'zero', assignee: '', due: '2030-05-01', status: 'todo' };
const item = { id: 'b1', title: 'Бетон', stageId: 'foundation', plan: 100.1, actual: 0, currency: 'BYN' };
// Файл первой версии формата: такие лежат у пользователей.
const emptyV1 = () => ({
  version: 1, tasks: [], checks: HIDDEN_WORKS.map(({ id }) => ({ id, date: '', note: '' })), budget: [], defects: [], decisions: [],
});
const parse = (changes) => parseState(JSON.stringify({ ...emptyV1(), ...changes }));
const parse2 = (changes) => parseState(JSON.stringify({ ...emptyState(), ...changes }));

test('в проекте 10 этапов, скрытые работы привязаны к существующим', () => {
  assert.equal(STAGES.length, 10);
  assert.equal(HIDDEN_WORKS.length, 5);
  for (const work of HIDDEN_WORKS) assert.ok(STAGES.some(({ id }) => id === work.stageId));
});

test('данные первой версии переносятся без потерь', () => {
  const state = {
    ...emptyV1(),
    tasks: [task],
    budget: [item],
    defects: [{ id: 'd1', title: '<b>Трещина</b>', location: 'Цоколь', assignee: '', date: '', severity: 'high', status: 'open' }],
    decisions: [{ id: 'r1', title: 'Плита', date: '2030-01-02', reason: 'Грунт\nслабый', alternatives: '', status: 'accepted' }],
  };
  state.checks[0] = { id: 'rebar', date: '2030-05-02', note: 'Шаг проверен' };
  const next = parseState(JSON.stringify(state, null, 2));
  assert.equal(next.version, 2);
  for (const kind of ['tasks', 'checks', 'budget', 'defects', 'decisions']) {
    assert.equal(next[kind].length, state[kind].length);
    state[kind].forEach((record, index) => assert.deepEqual({ ...next[kind][index], ...record }, next[kind][index]));
  }
  assert.equal(next.checks[0].title, 'Арматура фундамента (до заливки)');
  assert.deepEqual([next.tasks[0].updated, next.checks[0].updated, next.checks[1].updated], [1, 1, 0]);
  // Экспорт и импорт нового формата возвращают те же данные.
  assert.deepEqual(parseState(JSON.stringify(next)), next);
});

test('новые поля проверяются при импорте', () => {
  const file = { id: 'f1', name: 'a.jpg', type: 'image/jpeg' };
  const material = { id: 'm1', updated: 5, title: 'Песок' };
  assert.equal(parse2({ materials: [{ ...material, link: 'https://example.com/', files: [file] }] }).materials[0].unit, 'шт.');
  assert.throws(() => parse2({ materials: [{ ...material, link: 'javascript:alert(1)' }] }), /https/);
  assert.throws(() => parse2({ materials: [{ ...material, files: [{ ...file, type: 'text/html' }] }] }), /список файлов/);
  assert.throws(() => parse2({ materials: [{ ...material, qty: -1 }] }), /Нужно число/);
  assert.throws(() => parse2({ materials: [{ ...material, updated: 'x' }] }), /время изменения/);
  assert.throws(() => parse2({ expenses: [{ id: 'e1', updated: 5, title: 'X', date: '', amount: 5 }] }), /«Дата»/);
  assert.throws(() => parse2({ stages: [{ id: 'other', updated: 5 }] }), /неизвестная запись/);
  assert.throws(() => parse2({ deleted: [{ kind: 'constructor', id: 'a', updated: 1 }] }), /Удалённые/);
  assert.throws(() => parse2({ checks: [{ id: 'other', updated: 1 }] }), /неизвестный пункт/);
});

test('заготовки проходят проверку и не повторяют id', () => {
  const { SEASONS, PLAN, typicalPlan, orders, ...seeds } = globalThis.Rem.seeds;
  for (const [kind, items] of Object.entries(seeds)) {
    assert.equal(parse2({ [kind]: items.map((record) => ({ ...record, updated: 1 })) })[kind].length, items.length);
  }
  assert.deepEqual(SEASONS.flatMap(({ months }) => months).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  for (const order of orders) assert.deepEqual(checkRecord('orders', order).errors, {});
});

test('типовой план: даты идут подряд, ненужный этап пропущен, записи проходят проверку', () => {
  const { typicalPlan } = globalThis.Rem.seeds;
  const { changes, end } = typicalPlan({ title: 'Дом', start: '2030-04-01', skip: ['basement'] });
  const stages = changes.filter(({ kind }) => kind === 'stages').map(({ id, record }) => [id, record]);
  assert.deepEqual(stages.find(([id]) => id === 'basement')[1], { need: 'no' });
  const planned = stages.map(([, record]) => record).filter(({ need }) => need === 'yes');
  assert.equal(planned.length, 9);
  assert.equal(planned[0].start, '2030-04-01');
  for (let index = 1; index < planned.length; index += 1) assert.equal(planned[index].start, globalThis.Rem.calc.addDays(planned[index - 1].end, 1));
  assert.equal(end, planned.at(-1).end);
  for (const { kind, record } of changes) assert.deepEqual(checkRecord(kind, { ...blank(kind), ...record }).errors, {}, record.title);
  for (const { record } of changes.filter(({ kind }) => kind === 'tasks')) {
    const stage = stages.find(([id]) => id === record.stageId)[1];
    assert.ok(record.start >= stage.start && record.start <= record.due && record.due <= stage.end, record.title);
  }
  assert.equal(new Set(changes.map(({ kind, id }) => `${kind}/${id}`)).size, changes.length);
});

test('негодные файлы отклоняются', () => {
  assert.throws(() => parseState('{'), /не JSON/);
  for (const text of ['null', '[]', '5']) assert.throws(() => parseState(text), /не данные/);
  assert.throws(() => parse({ version: 3 }), /версия/);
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
  assert.deepEqual(state, parse({ tasks: [task] }));
  assert.equal('extra' in state || 'extra' in state.tasks[0], false);
  assert.equal(state.checks.length, HIDDEN_WORKS.length);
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
