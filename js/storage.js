// Чтение и запись данных в localStorage (или любое хранилище с тем же интерфейсом).
(function (root) {
  'use strict';

  const KEY = 'rem-planner:data';
  const V1_KEY = 'rem-planner:data-v1';

  // Повреждённые данные не затираются: возвращаются как есть вместе с текстом ошибки.
  function load(storage) {
    const { emptyState, parseState } = root.Rem.model;
    let raw;
    try {
      raw = storage().getItem(KEY);
    } catch {
      return { state: emptyState(), error: 'Браузер не даёт доступ к хранилищу', raw: null };
    }
    if (raw === null) return { state: emptyState(), error: '', raw: null };
    try {
      return { state: parseState(raw), error: '', raw };
    } catch (error) {
      return { state: emptyState(), error: error.message, raw };
    }
  }

  // Бросает исключение, если запись не удалась (например, нет места).
  // Данные первой версии при первом сохранении в новом формате остаются рядом отдельной копией.
  function save(storage, state) {
    const old = storage().getItem(KEY);
    if (old !== null && old.startsWith('{"version":1,') && storage().getItem(V1_KEY) === null) storage().setItem(V1_KEY, old);
    const text = JSON.stringify(state);
    storage().setItem(KEY, text);
    return text;
  }

  root.Rem = root.Rem || {};
  root.Rem.storage = { KEY, V1_KEY, load, save };
})(globalThis);
