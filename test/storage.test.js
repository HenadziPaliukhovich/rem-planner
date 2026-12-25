'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/model.js');
require('../js/storage.js');

const { KEY, load, save } = globalThis.Rem.storage;
const { emptyState } = globalThis.Rem.model;

function fakeStorage(initial = {}) {
  const data = { ...initial };
  const api = { getItem: (key) => data[key] ?? null, setItem: (key, value) => { data[key] = value; } };
  return { data, get: () => api };
}

test('пустое хранилище даёт пустой проект', () => {
  assert.deepEqual(load(fakeStorage().get), { state: emptyState(), error: '', raw: null });
});

test('сохранённое читается обратно', () => {
  const { get } = fakeStorage();
  const state = emptyState();
  state.checks[1].note = 'Два слоя';
  save(get, state);
  assert.deepEqual(load(get).state, state);
});

test('повреждённые данные остаются в хранилище', () => {
  const { get, data } = fakeStorage({ [KEY]: '{oops' });
  const result = load(get);
  assert.match(result.error, /не JSON/);
  assert.equal(result.raw, '{oops');
  assert.equal(data[KEY], '{oops');
});

test('недоступное хранилище: чтение сообщает об ошибке, запись бросает', () => {
  const denied = () => { throw new Error('denied'); };
  assert.match(load(denied).error, /доступ/);
  assert.throws(() => save(denied, emptyState()), /denied/);
});
