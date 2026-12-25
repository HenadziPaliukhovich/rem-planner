// Чтение и запись данных в localStorage (или любое хранилище с тем же интерфейсом).
(function (root) {
  'use strict';

  const KEY = 'rem-planner:data';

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
  function save(storage, state) {
    storage().setItem(KEY, JSON.stringify(state));
  }

  root.Rem = root.Rem || {};
  root.Rem.storage = { KEY, load, save };
})(globalThis);
