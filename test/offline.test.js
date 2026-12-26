'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const read = (name) => readFileSync(join(__dirname, '..', name), 'utf8');

test('офлайн-кэш содержит все файлы страницы, и они существуют', () => {
  const files = [...read('index.html').matchAll(/(?:src|href)="((?:js|css|icons)\/[^"]+)"/g)].map((match) => match[1]);
  assert.equal(files.length, 22);
  const { version } = JSON.parse(read('package.json'));
  assert.ok(read('sw.js').includes(`const VERSION = '${version}';`));
  assert.ok(read('CHANGELOG.md').includes(`## ${version}`));
  for (const address of files) {
    const [file, query] = address.split('?');
    if (/^(js|css)/.test(file)) assert.equal(query, `v=${version}`, address);
    assert.ok(read('sw.js').includes(`'${file}'`), file);
    assert.ok(existsSync(join(__dirname, '..', file)), file);
  }
});

test('манифест: иконки существуют, адреса относительные', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.start_url, './');
  for (const { src } of manifest.icons) assert.ok(existsSync(join(__dirname, '..', src)), src);
});
