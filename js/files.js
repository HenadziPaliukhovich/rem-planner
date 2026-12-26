// Фото и PDF в IndexedDB. В записях проекта хранятся только id, имя и тип файла.
(function (root) {
  'use strict';

  const { FILE_TYPES, isId } = root.Rem.model;
  const DB_NAME = 'rem-planner';
  const MAX_SIDE = 1600;
  const MAX_PDF = 20 * 1024 * 1024;
  const KEEP_UNUSED_MS = 24 * 60 * 60 * 1000;

  let opened;
  function open() {
    opened ||= new Promise((resolve, reject) => {
      const request = root.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    opened.catch(() => { opened = undefined; });
    return opened;
  }

  async function run(mode, action) {
    let db;
    try {
      db = await open();
    } catch {
      throw new Error('Браузер не даёт хранить файлы (например, в приватном режиме)');
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('files', mode);
      const request = action(transaction.objectStore('files'));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = transaction.onabort = () => reject(
        new Error(transaction.error?.name === 'QuotaExceededError' ? 'Нет места для файла' : 'Не удалось сохранить или прочитать файл'));
    });
  }

  // Содержимое хранится байтами: Blob внутри IndexedDB в части браузеров ненадёжен.
  const put = async (id, blob) => {
    const data = await blob.arrayBuffer();
    return run('readwrite', (store) => store.put({ id, type: blob.type, data, added: Date.now() }));
  };
  const get = async (id) => {
    const item = await run('readonly', (store) => store.get(id));
    return item ? new Blob([item.data], { type: item.type }) : null;
  };
  const ids = () => run('readonly', (store) => store.getAllKeys());

  async function compress(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error(`«${file.name}»: браузер не открывает это изображение`);
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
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
    if (isPdf && file.size > MAX_PDF) throw new Error(`«${file.name}»: PDF больше 20 МБ`);
    const blob = isPdf ? file : await compress(file);
    await put(id, blob);
    navigator.storage?.persist?.().catch(() => {});
    return { id, name: file.name.slice(-200), type: isPdf ? 'application/pdf' : 'image/jpeg' };
  }

  const urls = new Map();
  // Адрес файла для показа или null, если на этом устройстве его нет.
  async function url(id) {
    if (!urls.has(id)) {
      const blob = await get(id);
      if (!blob) return null;
      urls.set(id, URL.createObjectURL(blob));
    }
    return urls.get(id);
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

  // Проверяет раздел files из импортируемого текста: { id: Blob }.
  function unpack(text) {
    const { files = {} } = JSON.parse(text);
    if (files === null || typeof files !== 'object' || Array.isArray(files)) throw new Error('Файлы: неверный формат');
    return Object.entries(files).map(([id, value]) => {
      const match = typeof value === 'string' && /^data:([\w/+-]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
      if (!isId(id) || !match || !FILE_TYPES.includes(match[1])) throw new Error('Файлы: повреждённое вложение');
      let binary;
      try {
        binary = atob(match[2]);
      } catch {
        throw new Error('Файлы: повреждённое вложение');
      }
      return { id, blob: new Blob([Uint8Array.from(binary, (char) => char.charCodeAt(0))], { type: match[1] }) };
    });
  }

  // Содержимое файла с данным id никогда не меняется, поэтому имеющиеся не перезаписываются.
  async function putMissing(list) {
    const have = new Set(await ids());
    for (const { id, blob } of list) if (!have.has(id)) await put(id, blob);
  }

  // Удаляет файлы, на которые больше суток никто не ссылается.
  async function clean(state) {
    const used = new Set(refsOf(state).map((file) => file.id));
    const limit = Date.now() - KEEP_UNUSED_MS;
    await run('readwrite', (store) => {
      store.openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor) return;
        if (!used.has(cursor.key) && cursor.value.added < limit) cursor.delete();
        cursor.continue();
      };
    });
  }

  // Сколько файлов и байт занимает проект.
  async function usage(state) {
    let count = 0;
    let bytes = 0;
    for (const id of new Set(refsOf(state).map((file) => file.id))) {
      const blob = await get(id);
      if (blob) {
        count += 1;
        bytes += blob.size;
      }
    }
    return { count, bytes };
  }

  root.Rem.files = { add, url, pack, unpack, putMissing, clean, usage };
})(globalThis);
