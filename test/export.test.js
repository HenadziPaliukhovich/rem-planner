'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/model.js');
require('../js/calc.js');
require('../js/export.js');

const { csv, ics } = globalThis.Rem.exporter;

test('CSV: разделители, кавычки, числа и формулы', () => {
  assert.equal(csv([['а;б', 'он "сам"', 1234.5, '=1+1', '-5', '']]), '\uFEFF"а;б";"он ""сам""";1234,5;\'=1+1;\'-5;\r\n');
});

test('календарь: экранирование, событие на день, строки не длиннее 75 байт', () => {
  const text = ics([{ kind: 'tasks', id: 'a', date: '2030-12-31', title: 'Залить; бетон,\nмарка '.repeat(6), what: 'задача' }], new Date('2030-01-02T03:04:05Z'));
  assert.match(text, /DTSTART;VALUE=DATE:20301231\r\nDTEND;VALUE=DATE:20310101/);
  assert.match(text, /DTSTAMP:20300102T030405Z/);
  assert.ok(text.replaceAll('\r\n ', '').includes('Залить\\; бетон\\,\\nмарка'));
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
});
