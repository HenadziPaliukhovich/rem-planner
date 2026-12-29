#!/usr/bin/env node
// Управление сервером из командной строки: учётные записи, копии, выгрузка.
'use strict';
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { randomInt } = require('node:crypto');
const { openStore, filesOf } = require('./store.js');
const { createAuth } = require('./auth.js');
const { backup, restore, list } = require('./backup.js');

const DATA_DIR = resolve(process.env.DATA_DIR || 'data');
const BACKUP_DIR = resolve(process.env.BACKUP_DIR || join(DATA_DIR, 'backups'));
const HELP = `Использование: node server/cli.js КОМАНДА

  user add ИМЯ        создать учётную запись; пароль придумывается и показывается один раз
  user password ИМЯ   выдать новый пароль и закрыть все сеансы
  user logout ИМЯ     закрыть все сеансы (например, потерян телефон)
  user remove ИМЯ     удалить учётную запись; данные проекта остаются
  user list           список

  backup              сделать копию сейчас
  backups             список копий
  restore КОПИЯ       вернуть копию (сервер должен быть остановлен); правки с устройств добавятся при связи
  restore КОПИЯ --rollback   вернуть записи копии поверх более поздних правок и удалений
  export ФАЙЛ         весь проект с фото одним файлом; его открывает и сама программа

Свой пароль вместо случайного: передайте его в переменной REM_PASSWORD.
`;

// Без похожих друг на друга знаков: пароль набирают на телефоне.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newPassword = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');

const day = (time) => (time ? new Date(time).toISOString().slice(0, 16).replace('T', ' ') : '—');

async function users(store, [action, name]) {
  const auth = createAuth(store.db);
  if (action === 'list') {
    for (const user of auth.users()) console.log(`${user.name}\tсеансов: ${user.sessions}\tпоследняя связь (UTC): ${day(user.seen)}`);
    return;
  }
  if (!name) throw new Error('Укажите имя');
  if (action === 'add') {
    const password = process.env.REM_PASSWORD || newPassword();
    await auth.addUser(name, password);
    console.log(process.env.REM_PASSWORD ? `Готово: ${name}` : `Имя: ${name}\nПароль: ${password}\nПароль больше не покажется. Его можно сменить в программе: «Данные» → «Синхронизация».`);
    return;
  }
  const user = auth.findUser(name);
  if (!user) throw new Error(`Нет учётной записи «${name}»`);
  if (action === 'password') {
    const password = process.env.REM_PASSWORD || newPassword();
    await auth.setPassword(user, password);
    console.log(process.env.REM_PASSWORD ? 'Пароль сменён, сеансы закрыты.' : `Новый пароль: ${password}\nСеансы закрыты.`);
  } else if (action === 'logout') console.log(`Закрыто сеансов: ${auth.closeOthers(user)}`);
  else if (action === 'remove') {
    auth.removeUser(name);
    console.log('Учётная запись удалена, данные проекта остались.');
  } else throw new Error(HELP);
}

// Формат тот же, что у «Полной копии» в программе.
function exportProject(store, path) {
  if (!path) throw new Error('Укажите имя файла');
  let out;
  try {
    out = fs.openSync(path, 'wx', 0o600);
  } catch (error) {
    throw new Error(error.code === 'EEXIST' ? `Файл ${path} уже есть: укажите другое имя или удалите его`
      : `Не удалось создать ${path}: ${error.code === 'ENOENT' ? 'нет такой папки' : `нет доступа (${error.code})`}`);
  }
  const state = store.state();
  fs.writeSync(out, `${JSON.stringify(state).slice(0, -1)},"files":{`);
  let count = 0;
  let missing = 0;
  for (const id of filesOf(state)) {
    const file = store.file(id);
    if (!file) {
      missing += 1;
      continue;
    }
    fs.writeSync(out, `${count ? ',' : ''}\n${JSON.stringify(id)}:"data:${file.type};base64,${fs.readFileSync(store.filePath(id)).toString('base64')}"`);
    count += 1;
  }
  fs.writeSync(out, '}}\n');
  fs.closeSync(out);
  console.log(`Записано: ${path}. Фото и PDF: ${count}${missing ? `, ещё не загружено с устройств: ${missing}` : ''}.`);
}

async function main([command, ...args]) {
  if (command === 'backups') {
    console.log(list(BACKUP_DIR).join('\n') || `В ${BACKUP_DIR} копий нет.`);
    return;
  }
  if (command === 'restore') {
    const result = restore(DATA_DIR, BACKUP_DIR, args.find((item) => !item.startsWith('--')) || '', { rollback: args.includes('--rollback') });
    console.log(`Восстановлено записей: ${result.records}, файлов: ${result.files}.${result.previous ? `\nПрежняя база: ${result.previous}` : ''}\nЗапустите сервер.`);
    return;
  }
  if (!['user', 'backup', 'export'].includes(command)) {
    console.log(HELP);
    process.exitCode = command ? 1 : 0;
    return;
  }
  const store = openStore(DATA_DIR);
  try {
    if (command === 'user') await users(store, args);
    else if (command === 'export') exportProject(store, args[0]);
    else {
      const result = backup(store, BACKUP_DIR);
      console.log(`Копия: ${join(BACKUP_DIR, result.name)}, записей: ${result.records}, новых файлов: ${result.files}.`);
    }
  } finally {
    store.close();
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
