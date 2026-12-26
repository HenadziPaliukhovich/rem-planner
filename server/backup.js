// Резервные копии: снимок базы и файлы к нему. Лежат в отдельной папке, которую можно держать на другом диске.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { openDatabase, transaction } = require('./store.js');

const DAY = 86400000;
const KEEP_DAILY = 14;
const KEEP_MONTHLY = 6;
// Удалённые фото живут дольше самой старой копии.
const KEEP_FILES_MS = (KEEP_MONTHLY + 1) * 31 * DAY;
const NAME = /^rem-planner-(\d{4}-\d{2})-\d{2}T\d{6}(-\d+)?\.db$/;

const lockPath = (dir) => join(dir, 'server.lock');
const isRunning = (dir) => fs.statSync(lockPath(dir), { throwIfNoEntry: false })?.mtimeMs > Date.now() - 30000;

const list = (backupDir) => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((name) => NAME.test(name)).sort() : []);

// Время копии берётся из её имени: у скопированного файла дата другая.
const timeOf = (name) => Date.parse(name.replace(/^rem-planner-(.{10})T(\d\d)(\d\d)(\d\d).*$/, '$1T$2:$3:$4Z'));

function verify(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('копия повреждена');
    for (const { body } of db.prepare('SELECT body FROM records WHERE body IS NOT NULL').iterate()) JSON.parse(body);
    return db.prepare('SELECT count(*) AS records FROM records WHERE body IS NOT NULL').get().records;
  } finally {
    db.close();
  }
}

// Содержимое файла с данным id не меняется, поэтому дописываются только новые.
function copyFiles(from, to) {
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  let count = 0;
  for (const name of fs.readdirSync(from)) {
    if (name.endsWith('.part') || fs.existsSync(join(to, name))) continue;
    const part = join(to, `${name}.part`);
    fs.copyFileSync(join(from, name), part);
    fs.renameSync(part, join(to, name));
    count += 1;
  }
  return count;
}

function rotate(backupDir) {
  const names = list(backupDir).reverse();
  const months = new Map();
  // Первая копия каждого месяца — месячная.
  for (const name of names) months.set(NAME.exec(name)[1], name);
  const keep = new Set([...names.slice(0, KEEP_DAILY), ...[...months.values()].slice(0, KEEP_MONTHLY)]);
  for (const name of names) if (!keep.has(name)) fs.rmSync(join(backupDir, name));
}

function backup(store, backupDir, now = Date.now()) {
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const base = `rem-planner-${new Date(now).toISOString().slice(0, 19).replaceAll(':', '')}`;
  let name = `${base}.db`;
  for (let index = 1; fs.existsSync(join(backupDir, name)); index += 1) name = `${base}-${index}.db`;
  const part = join(backupDir, `${name}.part`);
  fs.rmSync(part, { force: true });
  store.db.prepare('VACUUM INTO ?').run(part);
  const records = verify(part);
  const files = copyFiles(join(store.dir, 'files'), join(backupDir, 'files'));
  fs.renameSync(part, join(backupDir, name));
  rotate(backupDir);
  // Из копии убираем файлы, которых давно нет в самом проекте.
  const alive = new Set(fs.readdirSync(join(store.dir, 'files')));
  for (const file of fs.readdirSync(join(backupDir, 'files'))) {
    const path = join(backupDir, 'files', file);
    if (!alive.has(file) && fs.statSync(path).mtimeMs < now - KEEP_FILES_MS) fs.rmSync(path);
  }
  return { name, records, files };
}

// Возвращает копию на место; сервер в это время должен быть остановлен. Нынешняя база остаётся рядом.
// Новая метка epoch заставляет устройства заново сверить всё, что у них есть, поэтому правки после копии не теряются.
// rollback — вернуть именно состояние копии: её записи становятся самыми поздними и перекрывают правки и удаления на устройствах.
function restore(dir, backupDir, name, { rollback = false, now = Date.now() } = {}) {
  if (isRunning(dir)) throw new Error('Сервер работает: сначала остановите его (после аварийной остановки подождите полминуты).');
  if (!list(backupDir).includes(name)) throw new Error(`Копии «${name}» нет в ${backupDir}`);
  const source = join(backupDir, name);
  const records = verify(source);
  fs.mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
  const target = join(dir, 'rem-planner.db');
  const fresh = `${target}.restore`;
  for (const end of ['', '-wal', '-shm']) fs.rmSync(fresh + end, { force: true });
  fs.copyFileSync(source, fresh);
  const db = openDatabase(fresh);
  transaction(db, () => {
    db.prepare("UPDATE meta SET value = ? WHERE key = 'epoch'").run(randomUUID());
    if (!rollback) return;
    for (const { kind, id, body } of db.prepare("SELECT kind, id, body FROM records WHERE body IS NOT NULL AND kind <> 'log'").all()) {
      db.prepare('UPDATE records SET updated = ?, body = ? WHERE kind = ? AND id = ?').run(now, JSON.stringify({ ...JSON.parse(body), updated: now }), kind, id);
    }
  });
  db.exec('PRAGMA journal_mode = DELETE');
  db.close();
  let previous = '';
  if (fs.existsSync(target)) {
    previous = `${target}.before-${new Date(now).toISOString().slice(0, 19).replaceAll(':', '')}`;
    // Сначала дописать журнал в саму базу, иначе последние изменения останутся в файле -wal.
    try {
      const old = new DatabaseSync(target);
      old.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      old.close();
    } catch {
      // База повреждена — сохраняем как есть.
    }
    fs.renameSync(target, previous);
    for (const end of ['-wal', '-shm']) if (fs.existsSync(target + end)) fs.renameSync(target + end, previous + end);
  }
  fs.renameSync(fresh, target);
  const files = fs.existsSync(join(backupDir, 'files')) ? copyFiles(join(backupDir, 'files'), join(dir, 'files')) : 0;
  return { records, files, previous };
}

module.exports = { backup, restore, list, timeOf, lockPath, KEEP_FILES_MS };
