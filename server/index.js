// Запуск: node server/index.js. Настройки — переменными окружения, см. README.
'use strict';
const { writeFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { openStore } = require('./store.js');
const { createApp } = require('./app.js');
const { backup, list, timeOf, lockPath, KEEP_FILES_MS } = require('./backup.js');

const { env } = process;
const DATA_DIR = resolve(env.DATA_DIR || 'data');
const BACKUP_DIR = resolve(env.BACKUP_DIR || join(DATA_DIR, 'backups'));
const DAY = 86400000;

const log = (entry) => process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);

const store = openStore(DATA_DIR);
const server = createApp({
  store, log, backupDir: BACKUP_DIR,
  trustProxy: env.TRUST_PROXY === '1', allowHttp: env.ALLOW_HTTP === '1',
  maxStorage: Number(env.MAX_STORAGE_MB || 10240) * 1024 * 1024,
});

// Копия раз в сутки; после простоя — сразу при запуске. Проверка каждый час переживает и перевод часов, и сон компьютера.
function daily() {
  try {
    const last = list(BACKUP_DIR).at(-1);
    // Пустой проект копировать незачем: первая копия появится в течение часа после первых записей.
    if (store.empty()) return;
    if (last && Date.now() - timeOf(last) < DAY - 1800000) return;
    log({ level: 'info', event: 'backup', ...backup(store, BACKUP_DIR) });
    store.cleanFiles(KEEP_FILES_MS);
  } catch (error) {
    log({ level: 'error', event: 'backup-failed', message: error.message });
  }
}
const timer = setInterval(daily, 3600000);

// Отметка «сервер работает»: по ней восстановление из копии понимает, что базу трогать нельзя.
// Кончилось место на диске — не повод останавливать сервер: читать записи можно и дальше.
const alive = () => {
  try {
    writeFileSync(lockPath(DATA_DIR), String(process.pid));
  } catch (error) {
    log({ level: 'error', event: 'lock-failed', message: error.message });
  }
};
const heartbeat = setInterval(alive, 10000);
alive();

let stopping = false;
function stop(signal) {
  if (stopping) return;
  stopping = true;
  log({ level: 'info', event: 'stop', signal });
  clearInterval(timer);
  clearInterval(heartbeat);
  const finish = () => {
    store.close();
    rmSync(lockPath(DATA_DIR), { force: true });
    process.exit(0);
  };
  server.close(finish);
  server.closeIdleConnections();
  // Незаконченные загрузки фото устройства повторят сами.
  setTimeout(() => server.closeAllConnections(), 5000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

server.on('error', (error) => {
  log({ level: 'error', event: 'listen-failed', message: error.message });
  process.exit(1);
});
server.listen(Number(env.PORT || 8080), env.HOST || '127.0.0.1', () => {
  const { address, port } = server.address();
  log({ level: 'info', event: 'start', address, port, version: require('../package.json').version, data: DATA_DIR, backups: BACKUP_DIR });
  if (!server.auth.users().length) log({ level: 'warn', event: 'no-users', message: 'Создайте учётную запись: node server/cli.js user add Имя' });
  daily();
});
