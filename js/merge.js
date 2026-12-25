// Слияние двух копий проекта по записям: у каждой записи побеждает более позднее изменение.
// Результат не зависит от того, какая из копий «своя», поэтому после обмена обе стороны совпадают.
(function (root) {
  'use strict';

  const MAX_LOG = 3000;

  // При равном времени выбор должен быть одинаковым на обоих устройствах.
  function isNewer(a, b) {
    if (a.updated !== b.updated) return a.updated > b.updated;
    return JSON.stringify(a) > JSON.stringify(b);
  }

  function trimLog(log) {
    return [...log].sort((a, b) => a.updated - b.updated || (a.id < b.id ? -1 : 1)).slice(-MAX_LOG);
  }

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
  root.Rem.merge = { merge, trimLog };
})(globalThis);
