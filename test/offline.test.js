'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const read = (name) => readFileSync(join(__dirname, '..', name), 'utf8');

test('офлайн-кэш содержит все файлы страницы, и они существуют', () => {
  const files = [...read('index.html').matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)].map((match) => match[1]);
  assert.equal(files.length, 6);
  for (const file of files) {
    assert.ok(read('sw.js').includes(`'${file}'`), file);
    assert.ok(existsSync(join(__dirname, '..', file)), file);
  }
});
