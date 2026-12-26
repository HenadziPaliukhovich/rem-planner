// Учётные записи, сеансы и защита от перебора паролей.
'use strict';
const { scrypt, randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const DAY = 86400000;
const SESSION_MS = 90 * DAY;
const MIN_PASSWORD = 10;
const COST = { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password.normalize('NFKC'), salt, 32, COST);
  return `scrypt$${COST.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [, n, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { ...COST, N: Number(n) });
  return timingSafeEqual(actual, expected);
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new Error(`Пароль короче ${MIN_PASSWORD} знаков`);
  if (password.length > 200) throw new Error('Пароль длиннее 200 знаков');
}

const digest = (token) => createHash('sha256').update(token).digest('hex');

// После нескольких ошибок подряд с одного адреса пауза удваивается: 1, 2, 4… минуты, не больше 15.
function createThrottle({ free = 5, now = Date.now } = {}) {
  const failures = new Map();
  return {
    wait(key) {
      const item = failures.get(key);
      return item && item.until > now() ? Math.ceil((item.until - now()) / 1000) : 0;
    },
    fail(key) {
      for (const [other, item] of failures) if (item.last < now() - 3600000) failures.delete(other);
      const item = failures.get(key) || { count: 0, until: 0 };
      item.count += 1;
      item.last = now();
      if (item.count >= free) item.until = now() + Math.min(15, 2 ** (item.count - free)) * 60000;
      failures.set(key, item);
    },
    reset: (key) => failures.delete(key),
  };
}

function createAuth(db) {
  const findUser = (name) => db.prepare('SELECT * FROM users WHERE name = ?').get(name.trim());
  // Проверка идёт столько же времени и для несуществующего имени.
  let dummy;

  return {
    findUser,
    users: () => db.prepare(`SELECT name, created, (SELECT count(*) FROM sessions WHERE user_id = users.id) AS sessions,
      (SELECT max(seen) FROM sessions WHERE user_id = users.id) AS seen FROM users ORDER BY name`).all(),
    async addUser(name, password) {
      const clean = name.trim();
      if (!clean || clean.length > 60) throw new Error('Имя: от 1 до 60 знаков');
      if (findUser(clean)) throw new Error(`«${clean}» уже есть`);
      checkPassword(password);
      db.prepare('INSERT INTO users (name, password, created) VALUES (?, ?, ?)').run(clean, await hashPassword(password), Date.now());
    },
    removeUser: (name) => db.prepare('DELETE FROM users WHERE name = ?').run(name.trim()).changes > 0,
    // Новый пароль закрывает все сеансы, кроме текущего.
    async setPassword(user, password, keepHash = '') {
      checkPassword(password);
      db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await hashPassword(password), user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND hash <> ?').run(user.id, keepHash);
    },
    async login(name, password) {
      const user = findUser(name);
      dummy ||= await hashPassword(randomBytes(8).toString('hex'));
      const ok = await verifyPassword(password, user ? user.password : dummy);
      return user && ok ? user : null;
    },
    openSession(user, agent) {
      const token = randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE seen < ?').run(Date.now() - SESSION_MS);
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(digest(token), user.id, Date.now(), Date.now(), agent.slice(0, 200));
      return token;
    },
    session(token) {
      if (!token) return null;
      const row = db.prepare(`SELECT sessions.hash, sessions.seen, users.id, users.name, users.password FROM sessions
        JOIN users ON users.id = sessions.user_id WHERE sessions.hash = ?`).get(digest(token));
      if (!row || row.seen < Date.now() - SESSION_MS) return null;
      // Отметку обновляем не чаще раза в час, чтобы не писать в базу на каждый запрос.
      const renew = row.seen < Date.now() - 3600000;
      if (renew) db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').run(Date.now(), row.hash);
      return { ...row, renew };
    },
    closeSession: (hash) => db.prepare('DELETE FROM sessions WHERE hash = ?').run(hash),
    closeOthers: (user, hash = '') => db.prepare('DELETE FROM sessions WHERE user_id = ? AND hash <> ?').run(user.id, hash).changes,
  };
}

module.exports = { createAuth, createThrottle, verifyPassword, SESSION_MS };
