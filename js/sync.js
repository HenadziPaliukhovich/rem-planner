// Обмен со своим сервером. Без сервера программа работает как раньше: этот файл тогда ничего не делает.
// Изменения копятся в очереди на устройстве и уходят при первой возможности; объединяет их js/merge.js.
(function (root) {
  'use strict';

  const { KINDS, VERSION, emptyState, parseChanges } = root.Rem.model;
  const { merge, changesBetween, keyOf } = root.Rem.merge;
  const core = root.Rem.core;
  const files = root.Rem.files;
  const { app, meta, saveMeta } = core;

  const BATCH = 400;
  const BATCH_CHARS = 1500000;
  const POLL_MS = 30000;
  const MAX_WAIT_MS = 300000;
  // Сервер подставляет сюда свою версию; у файла и статического сайта отметка пустая.
  const available = Boolean(document.querySelector('meta[name="rem-server"]').content);

  class ApiError extends Error {
    constructor(status, message, data = {}) {
      super(message);
      Object.assign(this, { status, data });
    }
  }

  async function api(method, path, { json, blob, timeout = 30000 } = {}) {
    let response;
    try {
      response = await fetch(`api/${path}`, {
        method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(timeout),
        headers: { 'X-Rem': '1', ...(json ? { 'Content-Type': 'application/json' } : {}), ...(blob ? { 'Content-Type': blob.type } : {}) },
        body: json ? JSON.stringify(json) : blob,
      });
      if (response.ok) return method === 'GET' && path.startsWith('files/') ? await response.blob() : await response.json();
    } catch {
      throw new ApiError(0, 'Нет связи с сервером');
    }
    const data = await response.json().catch(() => ({}));
    // Так отвечает прокси, пока сам сервер остановлен или обновляется.
    if ([502, 503, 504].includes(response.status)) throw new ApiError(0, 'Нет связи с сервером');
    throw new ApiError(response.status, data.error || `Сервер ответил ошибкой ${response.status}`, data);
  }

  // Что видно в шапке: phase — idle, busy, offline, login, error.
  const status = { phase: 'idle', text: '', filesLeft: 0 };
  let onStatus = () => {};
  function setStatus(phase, text = '', filesLeft = 0) {
    Object.assign(status, { phase, text, filesLeft });
    onStatus();
  }

  const linked = () => available && Boolean(meta().user);

  // --- Записи ---

  const allKeys = (state) => Object.fromEntries(changesBetween(emptyState(), state).map((change) => [keyOf(change), null]));

  // Другая база: сверяем всё заново. Неотправленные правки идут первыми и помнят основу, чтобы расхождение было видно.
  function startOver(epoch) {
    core.adopt();
    const { dirty } = meta();
    saveMeta({ epoch, cursor: 0, dirty: { ...dirty, ...allKeys(app.state), ...dirty } });
  }

  function lookup(state) {
    const index = new Map(state.deleted.map((mark) => [`${mark.kind}/${mark.id}`, { ...mark, deleted: true }]));
    for (const kind of KINDS) for (const record of state[kind]) if (record.updated > 0) index.set(`${kind}/${record.id}`, { kind, record });
    return index;
  }

  const timeOf = (change) => (change.deleted ? change.updated : change.record.updated);

  // Часы устройства отличаются от серверных: поправляем время ещё не отправленных правок,
  // иначе спешащий телефон всегда побеждал бы, а отстающий всегда проигрывал.
  function setClock(serverNow) {
    const info = meta();
    const offset = serverNow - Date.now();
    const shift = offset - (info.offset || 0);
    core.adopt();
    const fix = (kind, id, updated) => {
      const base = info.dirty[`${kind}/${id}`];
      if (base === undefined) return updated;
      // Записи, сделанные до подключения, могли прийти и с другого устройства: их только не пускаем в будущее.
      if (base === null) return Math.min(updated, serverNow);
      return Math.max(base + 1, updated + shift);
    };
    const next = { ...app.state };
    for (const kind of KINDS) {
      next[kind] = next[kind].map((record) => {
        const updated = record.updated && fix(kind, record.id, record.updated);
        return updated === record.updated ? record : { ...record, updated };
      });
    }
    next.deleted = next.deleted.map((mark) => ({ ...mark, updated: fix(mark.kind, mark.id, mark.updated) }));
    core.commit(next, { remote: true });
    saveMeta({ offset: Math.abs(offset) < 2000 ? 0 : offset });
  }

  function nextBatch() {
    core.adopt();
    const { dirty } = meta();
    const index = lookup(app.state);
    const changes = [];
    let size = 0;
    for (const [key, base] of Object.entries(dirty)) {
      const change = index.get(key);
      if (!change) {
        delete dirty[key];
        continue;
      }
      changes.push({ ...change, base });
      size += JSON.stringify(change).length;
      if (changes.length >= BATCH || size > BATCH_CHARS) break;
    }
    saveMeta({ dirty });
    return changes;
  }

  function receive(data, sent) {
    core.adopt();
    const incoming = parseChanges(data.changes);
    const before = lookup(app.state);
    const { dirty } = meta();
    const arrived = lookup(incoming);
    for (const change of sent) {
      const key = keyOf(change);
      const mine = before.get(key);
      // Пока запрос шёл, запись могли поправить ещё раз — тогда она остаётся в очереди.
      if (!mine || timeOf(mine) === timeOf(change)) delete dirty[key];
      // Если на сервере победила чужая версия, человек её не видел: прежняя основа (base) даст заметить расхождение.
      else dirty[key] = arrived.has(key) ? change.base : timeOf(change);
    }
    // Сначала данные, потом отметка о них: после сбоя между двумя записями обмен просто повторится.
    if (data.changes.length) core.commit(merge(app.state, incoming).state, { remote: true });
    saveMeta({ dirty, cursor: data.cursor, conflicts: data.conflicts, user: data.user, last: Date.now(), backup: data.backup });
  }

  async function syncRecords() {
    let clockChecked = false;
    let restarted = false;
    for (;;) {
      const changes = nextBatch();
      const { epoch, cursor, offset = 0 } = meta();
      let data;
      try {
        data = await api('POST', 'sync', { json: { version: VERSION, epoch, cursor, changes, now: Date.now() + offset, clockChecked }, timeout: 120000 });
      } catch (error) {
        if (error.data?.clock && !clockChecked) {
          clockChecked = true;
          setClock(error.data.clock);
          continue;
        }
        if (error.data?.epoch && !restarted) {
          restarted = true;
          startOver(error.data.epoch);
          continue;
        }
        throw error;
      }
      receive(data, changes);
      if (!data.more && !Object.keys(meta().dirty).length) return data.wanted;
    }
  }

  // --- Фото ---

  const missingUntil = new Map();

  // Файл с сервера для показа или копии; null — его там ещё нет или нет связи.
  async function fetchFile(id) {
    if (!linked() || missingUntil.get(id) > Date.now()) return null;
    try {
      return await api('GET', `files/${id}`, { timeout: 120000 });
    } catch {
      missingUntil.set(id, Date.now() + 60000);
      return null;
    }
  }

  async function sendFiles(wanted) {
    const have = new Set(await files.ids());
    const queue = wanted.filter((id) => have.has(id));
    let refused = null;
    for (const [index, id] of queue.entries()) {
      setStatus('busy', '', queue.length - index);
      const blob = await files.local(id);
      try {
        if (blob) await api('PUT', `files/${id}`, { blob, timeout: 300000 });
      } catch (error) {
        // Один негодный файл не должен задерживать остальные.
        if (error.status < 400 || error.status === 401 || error.status >= 500) throw error;
        refused ||= error;
      }
    }
    if (refused) throw refused;
    return queue.length;
  }

  async function fetchAll() {
    if (!meta().allFiles) return;
    const have = new Set(await files.ids());
    const queue = [...new Set(files.refsOf(app.state).map(({ id }) => id))].filter((id) => !have.has(id));
    for (const [index, id] of queue.entries()) {
      setStatus('busy', '', queue.length - index);
      await files.get(id);
    }
  }

  // --- Когда обмениваться ---

  let running = false;
  let again = false;
  let failures = 0;
  let timer = 0;

  function schedule(ms) {
    clearTimeout(timer);
    if (linked()) timer = setTimeout(run, ms);
  }

  // Две вкладки не должны обмениваться одновременно.
  const exclusive = (action) => (root.navigator.locks
    ? root.navigator.locks.request('rem-planner-sync', { ifAvailable: true }, (lock) => (lock ? action() : null)) : action());

  async function run() {
    if (!linked() || app.loadError || status.phase === 'login') return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    again = false;
    try {
      await exclusive(async () => {
        if (Object.keys(meta().dirty).length || status.phase !== 'idle') setStatus('busy');
        let wanted = await syncRecords();
        for (let round = 0; wanted.length && round < 20; round += 1) {
          if (!(await sendFiles(wanted))) break;
          wanted = await syncRecords();
        }
        await fetchAll();
      });
      failures = 0;
      missingUntil.clear();
      setStatus('idle');
    } catch (error) {
      failures += 1;
      if (error.status === 401) setStatus('login');
      else if (error.status === 0) setStatus('offline');
      else setStatus('error', error.message);
    }
    running = false;
    if (again) schedule(0);
    else if (!document.hidden) schedule(failures ? Math.min(MAX_WAIT_MS, 5000 * 2 ** (failures - 1)) : POLL_MS);
  }

  // --- Вход и выход ---

  const isEmpty = (state) => KINDS.every((kind) => state[kind].every((record) => record.updated === 0));

  // choose(решение) спрашивает, что делать, если данные есть и здесь, и на сервере: 'merge' или 'server'.
  async function login(name, password, choose) {
    const { user } = await api('POST', 'login', { json: { name, password } });
    const session = await api('GET', 'session');
    if (meta().epoch !== session.epoch) {
      const both = !session.empty && !isEmpty(app.state);
      if (both && (await choose()) === 'server') {
        saveMeta({ epoch: '', dirty: {} });
        core.commit(emptyState(), { remote: true });
      }
      startOver(session.epoch);
      saveMeta({ conflicts: [] });
    }
    saveMeta({ user });
    setStatus('busy');
    failures = 0;
    await run();
  }

  // Очередь остаётся: после нового входа неотправленные правки уйдут.
  async function logout() {
    await api('POST', 'logout').catch((error) => { if (error.status) throw error; });
    clearTimeout(timer);
    saveMeta({ user: '' });
    setStatus('idle');
  }

  function start() {
    files.setRemote(fetchFile);
    if (!available) return;
    root.addEventListener('online', () => schedule(0));
    root.addEventListener('offline', () => { if (linked()) setStatus('offline'); });
    document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : schedule(0)));
    schedule(0);
  }

  root.Rem.sync = {
    available, linked, status, api, run, login, logout, start,
    // Небольшая задержка собирает несколько правок подряд в один запрос.
    changed: () => schedule(1000),
    pending: () => Object.keys(meta().dirty || {}).filter((key) => !key.startsWith('log/')).length,
    onStatus: (listener) => { onStatus = listener; },
  };
})(globalThis);
