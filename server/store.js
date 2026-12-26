// Данные на сервере: записи проекта в SQLite, фото и PDF — файлами рядом.
// Правила объединения те же, что в самой программе: js/merge.js.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
require('../js/model.js');
require('../js/merge.js');

const { emptyState, parseChanges, withFixed, KINDS } = globalThis.Rem.model;
const { merge, changesBetween, keyOf } = globalThis.Rem.merge;

const PAGE = 1000;
const MAX_CONFLICTS = 200;

// Каждая строка переводит базу на следующую версию (PRAGMA user_version). Старые строки не менять.
const MIGRATIONS = [`
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created INTEGER NOT NULL, seen INTEGER NOT NULL, agent TEXT NOT NULL
  ) STRICT;
  CREATE TABLE records (
    kind TEXT NOT NULL, id TEXT NOT NULL, updated INTEGER NOT NULL, body TEXT, rev INTEGER NOT NULL,
    PRIMARY KEY (kind, id)
  ) STRICT;
  CREATE INDEX records_rev ON records (rev);
  CREATE TABLE conflicts (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by TEXT NOT NULL, kind TEXT NOT NULL, record TEXT NOT NULL,
    lost TEXT NOT NULL, kept TEXT
  ) STRICT;
  CREATE TABLE files (id TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, added INTEGER NOT NULL, unused INTEGER) STRICT;
`];

function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  if (version > MIGRATIONS.length) {
    db.close();
    throw new Error('База создана более новой версией программы: обновите сервер.');
  }
  for (let index = version; index < MIGRATIONS.length; index += 1) {
    transaction(db, () => {
      db.exec(MIGRATIONS[index]);
      if (index === 0) db.prepare("INSERT INTO meta VALUES ('epoch', ?)").run(randomUUID());
      db.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
  return db;
}

function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const filesOf = (state) => new Set(KINDS.flatMap((kind) => state[kind].flatMap((record) => (record.files || []).map(({ id }) => id))));

function openStore(dir) {
  fs.mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
  const db = openDatabase(join(dir, 'rem-planner.db'));
  const filePath = (id) => join(dir, 'files', id);
  // Сначала записи, потом папка: файл, который работающий сервер добавит между ними, не сочтём пропавшим.
  const known = db.prepare('SELECT id FROM files').all();
  const onDisk = new Set(fs.readdirSync(join(dir, 'files')));
  // Недокачанные файлы остаются только после аварийной остановки. Свежие может дописывать работающий сервер.
  for (const name of onDisk) {
    if (name.endsWith('.part') && fs.statSync(filePath(name), { throwIfNoEntry: false })?.mtimeMs < Date.now() - 3600000) fs.rmSync(filePath(name), { force: true });
  }
  // Запись о файле без самого файла убираем: устройства пришлют его ещё раз.
  for (const { id } of known) if (!onDisk.has(id)) db.prepare('DELETE FROM files WHERE id = ?').run(id);

  const sql = {
    put: db.prepare(`INSERT INTO records (kind, id, updated, body, rev) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (kind, id) DO UPDATE SET updated = excluded.updated, body = excluded.body, rev = excluded.rev`),
    since: db.prepare('SELECT * FROM records WHERE rev > ? ORDER BY rev LIMIT ?'),
    drop: db.prepare('DELETE FROM records WHERE kind = ? AND id = ?'),
    conflict: db.prepare('INSERT INTO conflicts (at, by, kind, record, lost, kept) VALUES (?, ?, ?, ?, ?, ?)'),
    sameConflict: db.prepare('SELECT 1 FROM conflicts WHERE kind = ? AND record = ? AND lost = ?'),
    conflicts: db.prepare('SELECT * FROM conflicts ORDER BY id DESC LIMIT 50'),
    lost: db.prepare('SELECT lost FROM conflicts'),
    file: db.prepare('SELECT * FROM files WHERE id = ?'),
  };

  const epoch = () => db.prepare("SELECT value FROM meta WHERE key = 'epoch'").get().value;

  function read() {
    const result = emptyState();
    const lists = Object.fromEntries(KINDS.map((kind) => [kind, []]));
    for (const row of db.prepare('SELECT * FROM records ORDER BY rev').iterate()) {
      if (row.body === null) result.deleted.push({ kind: row.kind, id: row.id, updated: row.updated });
      else lists[row.kind].push(JSON.parse(row.body));
    }
    for (const kind of KINDS) result[kind] = withFixed(kind, lists[kind]);
    return result;
  }

  let state = read();
  let { rev } = db.prepare('SELECT coalesce(max(rev), 0) AS rev FROM records').get();
  const stored = new Set(db.prepare('SELECT id FROM files').all().map(({ id }) => id));

  // Версия записи на сервере: сама запись, отметка об удалении или ничего.
  function current(kind, id) {
    const record = state[kind].find((item) => item.id === id);
    if (record && record.updated > 0) return { updated: record.updated, record };
    const mark = state.deleted.find((item) => item.kind === kind && item.id === id);
    return mark ? { updated: mark.updated, record: null } : null;
  }

  // Обе стороны правили одну запись, не видя правки другой: проигравшая версия сохраняется, чтобы её можно было вернуть.
  function findConflicts(changes, next) {
    return changes.flatMap(({ kind, base, record, deleted, id: deletedId, updated }) => {
      if (kind === 'log' || !Number.isInteger(base)) return [];
      const id = deleted ? deletedId : record.id;
      const mine = deleted ? null : record;
      const time = deleted ? updated : record.updated;
      const server = current(kind, id);
      // Более старая, чем основа, бывает только после восстановления из копии: устройство её уже видело.
      if (!server || server.updated <= base || server.updated === time) return [];
      const kept = next[kind].find((item) => item.id === id) || null;
      const iWon = kept ? kept.updated === time && !deleted : Boolean(deleted);
      const lost = iWon ? server.record : mine;
      if (!lost) return [];
      const content = (value) => value && JSON.stringify({ ...value, updated: 0 });
      return content(lost) === content(kept) ? [] : [{ kind, id, lost, kept }];
    });
  }

  function apply(changes, by, now) {
    const incoming = parseChanges(changes);
    const next = merge(state, incoming).state;
    // Берём проверенные записи, а не присланные: в них нет лишних полей.
    const clean = new Map([...KINDS.flatMap((kind) => incoming[kind].map((record) => ({ kind, record }))),
      ...incoming.deleted.map((mark) => ({ ...mark, deleted: true }))].map((change) => [keyOf(change), change]));
    const conflicts = findConflicts(changes.map((change) => ({ ...clean.get(keyOf(change)), base: change.base })), next);
    const result = changesBetween(state, next);
    const logIds = new Set(next.log.map(({ id }) => id));
    const oldLog = state.log.filter(({ id }) => !logIds.has(id));
    if (!result.length && !conflicts.length) return;
    const before = rev;
    try {
      transaction(db, () => {
        for (const change of result) {
          rev += 1;
          if (change.deleted) sql.put.run(change.kind, change.id, change.updated, null, rev);
          else sql.put.run(change.kind, change.record.id, change.record.updated, JSON.stringify(change.record), rev);
        }
        for (const { id } of oldLog) sql.drop.run('log', id);
        for (const { kind, id, lost, kept } of conflicts) {
          const text = JSON.stringify(lost);
          // Повтор того же запроса после обрыва связи не должен записать расхождение дважды.
          if (!sql.sameConflict.get(kind, id, text)) sql.conflict.run(now, by, kind, id, text, kept && JSON.stringify(kept));
        }
        if (conflicts.length) db.prepare('DELETE FROM conflicts WHERE id NOT IN (SELECT id FROM conflicts ORDER BY id DESC LIMIT ?)').run(MAX_CONFLICTS);
      });
    } catch (error) {
      rev = before;
      throw error;
    }
    state = next;
  }

  // Принимает изменения устройства и отдаёт то, чего оно ещё не видело.
  function sync({ changes, cursor, by, now = Date.now() }) {
    if (changes.length) apply(changes, by, now);
    const rows = sql.since.all(cursor, PAGE + 1);
    const more = rows.length > PAGE;
    if (more) rows.pop();
    const own = new Map(changes.map((change) => [keyOf(change), change]));
    return {
      cursor: rows.length ? rows.at(-1).rev : Math.max(cursor, rev),
      more,
      // Только что присланное и принятое без изменений обратно не отправляем.
      changes: rows.filter((row) => {
        const sent = own.get(`${row.kind}/${row.id}`);
        if (!sent || Boolean(sent.deleted) !== (row.body === null)) return true;
        // Время может совпасть у разных версий (у данных первого формата оно одно на всех), поэтому сверяем и содержание.
        return sent.deleted ? sent.updated !== row.updated : JSON.stringify(sent.record) !== row.body;
      }).map((row) => (row.body === null ? { kind: row.kind, id: row.id, updated: row.updated, deleted: true }
        : { kind: row.kind, record: JSON.parse(row.body) })),
      wanted: more ? [] : missingFiles(),
      conflicts: sql.conflicts.all().map(({ lost, kept, ...row }) => ({ ...row, lost: JSON.parse(lost), kept: kept && JSON.parse(kept) })),
    };
  }

  function register(id, type, size) {
    db.prepare('INSERT INTO files (id, type, size, added) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').run(id, type, size, Date.now());
    stored.add(id);
  }

  function addFile({ id, type, size, part }) {
    fs.renameSync(part, filePath(id));
    register(id, type, size);
  }

  // Файлы проигравших версий: версию можно вернуть, значит, и фото должно найтись.
  const lostFiles = () => sql.lost.all().flatMap(({ lost }) => JSON.parse(lost).files || []);

  // Каких файлов не хватает. Лежащий в папке, но не записанный в базу (база восстановлена из копии, а файл новее) сразу берём на учёт.
  function missingFiles() {
    const missing = new Set();
    for (const { id, type } of [...KINDS.flatMap((kind) => state[kind].flatMap((record) => record.files || [])), ...lostFiles()]) {
      if (stored.has(id) || missing.has(id)) continue;
      const size = fs.statSync(filePath(id), { throwIfNoEntry: false })?.size;
      if (size) register(id, type, size);
      else missing.add(id);
    }
    return [...missing];
  }

  // Файл без ссылок хранится, пока жива самая старая резервная копия, в которой он мог понадобиться.
  function cleanFiles(keepMs, now = Date.now()) {
    const used = new Set([...filesOf(state), ...lostFiles().map(({ id }) => id)]);
    for (const { id, unused } of db.prepare('SELECT id, unused FROM files').all()) {
      if (used.has(id)) {
        if (unused !== null) db.prepare('UPDATE files SET unused = NULL WHERE id = ?').run(id);
      } else if (unused === null) db.prepare('UPDATE files SET unused = ? WHERE id = ?').run(now, id);
      else if (unused < now - keepMs) {
        db.prepare('DELETE FROM files WHERE id = ?').run(id);
        stored.delete(id);
        fs.rmSync(filePath(id), { force: true });
      }
    }
  }

  return {
    db, dir, filePath, epoch, sync, addFile, cleanFiles,
    state: () => state,
    rev: () => rev,
    file: (id) => sql.file.get(id),
    filesSize: () => db.prepare('SELECT coalesce(sum(size), 0) AS size FROM files').get().size,
    dismiss: (id) => db.prepare('DELETE FROM conflicts WHERE id = ?').run(id),
    empty: () => KINDS.every((kind) => state[kind].every((record) => record.updated === 0)),
    close: () => db.close(),
  };
}

module.exports = { openStore, openDatabase, transaction, filesOf };
