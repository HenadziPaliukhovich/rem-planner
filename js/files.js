// Фото и PDF в IndexedDB. В записях проекта хранятся только id, имя и тип файла.
(function (root) {
  'use strict';

  const { FILE_TYPES, isId } = root.Rem.model;
  const DB_NAME = 'rem-planner';
  const MAX_SIDE = 1600;
  const THUMB_SIDE = 240;
  const MAX_PDF = 20 * 1024 * 1024;
  const KEEP_UNUSED_MS = 24 * 60 * 60 * 1000;

  let opened;
  function open() {
    opened ||= new Promise((resolve, reject) => {
      const request = root.indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = (event) => {
        if (event.oldVersion < 1) request.result.createObjectStore('files', { keyPath: 'id' });
        // Версия 2: уменьшенные снимки для списков. Их всегда можно сделать заново.
        request.result.createObjectStore('thumbs', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const db = request.result;
        // Другая вкладка с новой версией программы не должна ждать эту.
        db.onversionchange = () => {
          db.close();
          opened = undefined;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Закройте другие вкладки с планировщиком: в них открыта прежняя версия'));
    });
    opened.catch(() => { opened = undefined; });
    return opened;
  }

  async function run(mode, action, name = 'files') {
    let db;
    try {
      db = await open();
    } catch (error) {
      throw error?.name === 'Error' ? error : new Error('Браузер не даёт хранить файлы (например, в приватном режиме)');
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(name, mode);
      const request = action(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = transaction.onabort = () => reject(
        new Error(transaction.error?.name === 'QuotaExceededError' ? 'На устройстве нет места для файла. Освободите память или удалите ненужные фото' : 'Не удалось сохранить или прочитать файл'));
    });
  }

  // Содержимое хранится байтами: Blob внутри IndexedDB в части браузеров ненадёжен.
  const put = async (id, blob) => {
    const data = await blob.arrayBuffer();
    return run('readwrite', (store) => store.put({ id, type: blob.type, data, added: Date.now() }));
  };
  const local = async (id) => {
    const item = await run('readonly', (store) => store.get(id));
    return item ? new Blob([item.data], { type: item.type }) : null;
  };
  // Откуда брать файл, которого нет на устройстве. Задаётся в sync.js.
  let remote = async () => null;
  const get = async (id) => {
    const own = await local(id);
    if (own) return own;
    const blob = await remote(id);
    // Нет места — файл всё равно можно показать, просто он не сохранится.
    if (blob) await put(id, blob).catch(() => {});
    return blob;
  };
  const ids = () => run('readonly', (store) => store.getAllKeys());

  async function compress(file, side = MAX_SIDE) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error(`«${file.name}»: браузер не открывает это изображение`);
    }
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    // Перекодирование заодно убирает из фото координаты съёмки.
    return new Promise((resolve, reject) => canvas.toBlob((blob) =>
      (blob ? resolve(blob) : reject(new Error('Не удалось сжать фото'))), 'image/jpeg', 0.8));
  }

  // Сохраняет выбранный файл и возвращает его описание для записи.
  async function add(file, id) {
    const isPdf = file.type === 'application/pdf';
    if (!isPdf && !file.type.startsWith('image/')) throw new Error(`«${file.name}»: можно добавить только фото или PDF`);
    if (!file.size) throw new Error(`«${file.name}»: файл пустой`);
    if (isPdf && file.size > MAX_PDF) throw new Error(`«${file.name}»: PDF больше 20 МБ`);
    const blob = isPdf ? file : await compress(file);
    await put(id, blob);
    navigator.storage?.persist?.().catch(() => {});
    return { id, name: file.name.slice(-200), type: isPdf ? 'application/pdf' : 'image/jpeg' };
  }

  // Уменьшенный снимок: полный размер в списке из сотни записей занял бы гигабайт памяти.
  async function thumbnail(id) {
    const saved = await run('readonly', (store) => store.get(id), 'thumbs');
    if (saved) return new Blob([saved.data], { type: 'image/jpeg' });
    const blob = await get(id);
    if (!blob) return null;
    const small = await compress(blob, THUMB_SIDE);
    const data = await small.arrayBuffer();
    await run('readwrite', (store) => store.put({ id, data }), 'thumbs').catch(() => {});
    return small;
  }

  const urls = new Map();
  // Адрес файла для показа или null, если его нет ни здесь, ни на сервере.
  async function url(id, small = false) {
    const key = small ? `small/${id}` : id;
    if (!urls.has(key)) {
      const blob = await (small ? thumbnail(id) : get(id));
      if (!blob) return null;
      if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob));
    }
    return urls.get(key);
  }

  const refsOf = (state) => root.Rem.model.KINDS.flatMap((kind) => state[kind].flatMap((record) => record.files || []));

  function toDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
      reader.readAsDataURL(blob);
    });
  }

  // Проект вместе с файлами. Собирается по частям, чтобы не держать всё одной строкой.
  async function pack(state, withFiles) {
    const parts = [JSON.stringify(state, null, 2).replace(/\n}$/, '')];
    let missing = 0;
    if (withFiles) {
      parts.push(',\n  "files": {');
      let first = true;
      for (const id of new Set(refsOf(state).map((file) => file.id))) {
        const blob = await get(id);
        if (!blob) {
          missing += 1;
          continue;
        }
        parts.push(new Blob([`${first ? '' : ','}\n    ${JSON.stringify(id)}: ${JSON.stringify(await toDataUrl(blob))}`]));
        first = false;
      }
      parts.push('\n  }');
    }
    parts.push('\n}\n');
    return { blob: new Blob(parts, { type: 'application/json' }), missing };
  }

  // Полная копия — сотни мегабайт, поэтому встроенный способ, если он есть, намного быстрее.
  function fromBase64(text) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  // Проверяет раздел files из импортируемого текста: { id: Blob }.
  function unpack(text) {
    const { files = {} } = JSON.parse(text);
    if (files === null || typeof files !== 'object' || Array.isArray(files)) throw new Error('Файлы: неверный формат');
    return Object.entries(files).map(([id, value]) => {
      const match = typeof value === 'string' && /^data:([\w/+-]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
      if (!isId(id) || !match || !FILE_TYPES.includes(match[1])) throw new Error('Файлы: повреждённое вложение');
      let bytes;
      try {
        bytes = fromBase64(match[2]);
      } catch {
        throw new Error('Файлы: повреждённое вложение');
      }
      return { id, blob: new Blob([bytes], { type: match[1] }) };
    });
  }

  // Содержимое файла с данным id никогда не меняется, поэтому имеющиеся не перезаписываются.
  async function putMissing(list) {
    const have = new Set(await ids());
    for (const { id, blob } of list) if (!have.has(id)) await put(id, blob);
  }

  // Удаляет файлы, на которые больше суток никто не ссылается.
  async function clean(state, reserved = []) {
    const used = new Set([...refsOf(state), ...reserved].map((file) => file.id));
    const limit = Date.now() - KEEP_UNUSED_MS;
    await run('readwrite', (store) => {
      store.openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor) return;
        if (!used.has(cursor.key) && cursor.value.added < limit) cursor.delete();
        cursor.continue();
      };
    });
    const extra = (await run('readonly', (store) => store.getAllKeys(), 'thumbs')).filter((id) => !used.has(id));
    if (extra.length) await run('readwrite', (store) => { extra.forEach((id) => store.delete(id)); }, 'thumbs');
  }

  // Стирает все файлы: при выходе с чужого устройства.
  async function wipe() {
    for (const name of ['files', 'thumbs']) await run('readwrite', (store) => { store.clear(); }, name);
    for (const address of urls.values()) URL.revokeObjectURL(address);
    urls.clear();
  }

  // Сколько файлов проекта есть здесь и всего, сколько места занято и обещал ли браузер не стирать данные сам.
  async function usage(state) {
    const have = new Set(await ids());
    const refs = new Set(refsOf(state).map((file) => file.id));
    const { usage: used = 0, quota = 0 } = await navigator.storage?.estimate?.().catch(() => ({})) || {};
    const persisted = await navigator.storage?.persisted?.().catch(() => false) || false;
    return { count: [...refs].filter((id) => have.has(id)).length, total: refs.size, used, quota, persisted };
  }

  root.Rem.files = { add, url, get, local, ids, refsOf, pack, unpack, putMissing, clean, wipe, usage, setRemote: (action) => { remote = action; } };
})(globalThis);
