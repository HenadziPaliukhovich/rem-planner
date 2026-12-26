// Оформление выбирается до первой отрисовки, чтобы вечером страница не вспыхивала белым.
(function (root) {
  'use strict';

  const KEY = 'rem-planner:theme';
  const dark = root.matchMedia('(prefers-color-scheme: dark)');

  function get() {
    try {
      return root.localStorage.getItem(KEY) || 'auto';
    } catch {
      return 'auto';
    }
  }

  function apply() {
    const chosen = get();
    const theme = chosen === 'auto' ? (dark.matches ? 'dark' : 'light') : chosen;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#1b1917' : '#ffffff';
  }

  dark.addEventListener('change', apply);
  apply();

  root.Rem = root.Rem || {};
  root.Rem.theme = {
    get,
    set(value) {
      root.localStorage.setItem(KEY, value);
      apply();
    },
  };
})(globalThis);
