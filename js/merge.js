// Слияние двух копий проекта по записям: у каждой записи побеждает более позднее изменение.
// Результат не зависит от того, какая из копий «своя», поэтому после обмена обе стороны совпадают.
(function (root) {
  'use strict';

  const MAX_LOG = 3000;
  // Место в localStorage ограничено примерно пятью миллионами знаков: история не должна вытеснить сами данные.
  const MAX_LOG_TEXT = 600000;

  // При равном времени выбор должен быть одинаковым на обоих устройствах.
  function isNewer(a, b) {
    if (a.updated !== b.updated) return a.updated > b.updated;
    return JSON.stringify(a) > JSON.stringify(b);
  }

  // Остаются последние записи, пока их не слишком много и по числу, и по объёму.
  function trimLog(log) {
    const list = [...log].sort((a, b) => a.updated - b.updated || (a.id < b.id ? -1 : 1)).slice(-MAX_LOG);
    let size = 0;
    let first = list.length;
    while (first > 0) {
      const { title, text, reason } = list[first - 1];
      size += 200 + title.length + text.length + reason.length;
      if (size > MAX_LOG_TEXT) break;
      first -= 1;
    }
    return list.slice(first);
  }

  // Чем второй набор отличается от первого. Нетронутые записи — те же самые объекты, поэтому сравнение быстрое.
  // Записи без изменений по времени и содержанию пропускаются.
  function changesBetween(before, after) {
    const result = [];
    for (const kind of root.Rem.model.KINDS) {
      if (before[kind] === after[kind]) continue;
      const old = new Map(before[kind].map((record) => [record.id, record]));
      for (const record of after[kind]) {
        const was = old.get(record.id);
        if (was === record || (was && was.updated === record.updated && JSON.stringify(was) === JSON.stringify(record))) continue;
        if (record.updated > 0) result.push({ kind, record });
      }
    }
    if (before.deleted !== after.deleted) {
      const old = new Map(before.deleted.map((mark) => [`${mark.kind}/${mark.id}`, mark.updated]));
      for (const mark of after.deleted) {
        if (old.get(`${mark.kind}/${mark.id}`) !== mark.updated) result.push({ ...mark, deleted: true });
      }
    }
    return result;
  }

  const keyOf = (change) => `${change.kind}/${change.deleted ? change.id : change.record.id}`;

  // report: списки { kind, title } — что изменится в local.
  function merge(local, remote) {
    const { KINDS, withFixed, titleOf } = root.Rem.model;
    const deleted = new Map();
    for (const mark of [...local.deleted, ...remote.deleted]) {
      const key = `${mark.kind}/${mark.id}`;
      if (!deleted.has(key) || deleted.get(key).updated < mark.updated) deleted.set(key, mark);
    }

    const state = { version: local.version };
    const report = { added: [], updated: [], removed: [], kept: [] };
    for (const kind of KINDS) {
      const mine = new Map(local[kind].map((record) => [record.id, record]));
      const theirs = new Map(remote[kind].map((record) => [record.id, record]));
      const result = [];
      for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
        const a = mine.get(id);
        const b = theirs.get(id);
        const winner = !b || (a && !isNewer(b, a)) ? a : b;
        const mark = deleted.get(`${kind}/${id}`);
        const note = { kind, title: titleOf(kind, winner) };
        if (mark && mark.updated >= winner.updated) {
          if (a) report.removed.push(note);
        } else {
          deleted.delete(`${kind}/${id}`);
          result.push(winner);
          if (kind === 'log') continue;
          if (!a) report.added.push(note);
          else if (winner === b) report.updated.push(note);
          else if (b && JSON.stringify(a) !== JSON.stringify(b)) report.kept.push(note);
        }
      }
      state[kind] = withFixed(kind, result);
    }
    state.log = trimLog(state.log);
    state.deleted = [...deleted.values()];
    return { state, report };
  }

  root.Rem = root.Rem || {};
  root.Rem.merge = { merge, trimLog, isNewer, changesBetween, keyOf };
})(globalThis);
