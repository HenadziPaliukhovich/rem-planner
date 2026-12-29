// Каркас страницы: меню, адреса разделов, поиск, печать, импорт и экспорт.
(function (root) {
  'use strict';

  const { el, button, icon, iconButton, confirmDialog, openDialog, download, ready } = root.Rem.ui;
  const storage = root.Rem.storage;
  const views = root.Rem.views;
  const core = root.Rem.core;
  const sync = root.Rem.sync;
  const { app, today, showDate } = core;

  // Группа меню: название, значок и разделы [id, название].
  const GROUPS = [
    ['Сводка', 'home', [['home', 'Сводка']]],
    ['Работы', 'works', [['stages', 'Этапы'], ['timeline', 'Сроки'], ['checks', 'Скрытые работы'], ['lists', 'Чек-листы']]],
    ['Деньги', 'money', [['expenses', 'Расходы'], ['budget', 'Бюджет'], ['payments', 'План платежей']]],
    ['Материалы', 'supply', [['materials', 'Материалы'], ['calc', 'Расчёты']]],
    ['Люди', 'people', [['contacts', 'Контакты'], ['orders', 'Наряды']]],
    ['Документы', 'documents', [['documents', 'Документы']]],
    ['Качество', 'quality', [['defects', 'Дефекты'], ['risks', 'Риски'], ['decisions', 'Решения']]],
    ['Дневник', 'diary', [['diary', 'Дневник'], ['report', 'Отчёт за неделю']]],
    ['Дом', 'house', [['rooms', 'Помещения'], ['plan', 'План']]],
    ['Данные', 'data', [['data', 'Данные'], ['log', 'История']]],
  ];
  // Что на телефоне под большим пальцем; остальное — в «Ещё».
  const BAR = ['Сводка', 'Работы', 'Деньги'];
  const TABS = GROUPS.flatMap(([, , tabs]) => tabs);
  // Что входит в печать всего проекта.
  const NOT_PRINTED = ['home', 'calc', 'data', 'log', 'report'];

  const main = document.getElementById('main');
  const nav = document.getElementById('tabs');
  const subnav = document.getElementById('subtabs');
  const bar = document.getElementById('bar');
  const chip = document.getElementById('sync-status');
  const searchInput = document.getElementById('search');
  const fileInput = document.getElementById('import-file');
  let activeTab = 'home';

  // Пока сохранённые данные не читаются, правка закрыта, чтобы их не затереть.
  function renderRecovery() {
    const actions = app.storedText === null ? [] : [
      button('Скачать сохранённые данные', () => download(app.storedText, 'rem-planner-damaged.json'), { id: 'save-damaged' }),
      button('Начать заново', () => confirmDialog('Начать заново?',
        `Сохранённые данные будут удалены. Сначала скачайте их.${core.meta().epoch ? ' Затем проект загрузится с сервера; то, что не успело отправиться, останется только в скачанном файле.' : ''}`,
        'Удалить и начать', () => {
          const linked = Boolean(core.meta().epoch);
          core.commit(app.state, { remote: true });
          if (linked) core.saveMeta({ cursor: 0, dirty: {} });
          sync.run();
        }),
      { id: 'start-over', class: 'danger' }),
    ];
    return el('section', { class: 'active' },
      el('h2', {}, 'Данные не открылись'),
      el('p', {}, `${app.loadError}. Ничего не изменено. Можно импортировать рабочую копию.`),
      el('div', { class: 'actions' }, ...actions));
  }

  const section = ([id, title], content) => el('section', { id, class: 'active' }, el('h2', {}, title), ...content.filter(Boolean));
  const navLink = (id, text, current, prefix, iconName) => el('a', { href: `#${id}`, id: `${prefix}-${id}`, 'aria-current': current ? 'page' : undefined },
    iconName ? icon(iconName) : null, el('span', {}, text));

  // Все разделы сразу: с телефона любой открывается в два нажатия.
  function openMenu() {
    const dialog = openDialog('Все разделы', [
      el('div', { class: 'menu' }, ...GROUPS.slice(1).map(([title, iconName, tabs]) => el('div', { class: 'menu-group' }, el('h3', {}, icon(iconName), title),
        el('div', { class: 'menu-links' }, ...tabs.map(([id, name]) => el('a', { href: `#${id}`, id: `menu-${id}`, onclick: () => dialog.close(), 'aria-current': id === activeTab ? 'page' : undefined }, name)))))),
      el('div', { class: 'actions' }, iconButton('print', 'Печать', () => {
        dialog.close();
        askPrint();
      }, { text: 'Печать', id: 'menu-print' }), iconButton('export', 'Экспорт', () => {
        dialog.close();
        views.data.exportProject(true);
      }, { text: 'Экспорт' }), iconButton('import', 'Импорт', () => {
        dialog.close();
        fileInput.click();
      }, { text: 'Импорт' }))]);
    dialog.classList.add('sheet');
  }

  const barButton = (iconName, text, onclick, props) => iconButton(iconName, text, onclick, { text, class: '', ...props });

  function renderSync() {
    chip.replaceChildren(...(sync.available && !app.loadError ? [views.data.syncChip()] : []));
  }

  function render() {
    const focusedId = document.activeElement?.id;
    const locked = app.loadError !== '';
    const query = searchInput.value;
    const group = GROUPS.find(([, , tabs]) => tabs.some(([id]) => id === activeTab));
    const isCurrent = (item) => item === group && !query;
    delete document.body.dataset.print;
    for (const id of ['export', 'print', 'search', 'add']) document.getElementById(id).disabled = locked;
    document.getElementById('print-title').textContent = [app.state.settings[0].title, `Отчёт на ${showDate(today())}`].filter(Boolean).join('. ');
    document.title = query || locked ? 'Rem-Planner' : `${TABS.find(([id]) => id === activeTab)[1]} — Rem-Planner`;
    nav.replaceChildren(...(locked ? [] : GROUPS.map((item) => navLink(item[2][0][0], item[0], isCurrent(item), 'group', item[1]))));
    const links = GROUPS.filter(([title]) => BAR.includes(title)).map((item) => navLink(item[2][0][0], item[0], isCurrent(item), 'bar', item[1]));
    links.splice(2, 0, barButton('plus', 'Записать', views.home.quickAdd, { id: 'bar-add', class: 'bar-add' }));
    bar.replaceChildren(...(locked ? [] : [...links, barButton('more', 'Ещё', openMenu, { id: 'bar-more', 'aria-current': !query && !BAR.includes(group[0]) ? 'page' : undefined })]));
    subnav.replaceChildren(...(locked || query || group[2].length === 1 ? [] : group[2].map(([id, title]) => navLink(id, title, id === activeTab, 'tab'))));
    renderSync();
    if (locked) main.replaceChildren(renderRecovery());
    else if (app.printing === 'all') main.replaceChildren(...TABS.filter(([id]) => !NOT_PRINTED.includes(id)).map((tab) => section(tab, views[tab[0]].render())));
    else if (query) main.replaceChildren(section(['found', 'Поиск'], views.home.renderSearch(query)));
    else main.replaceChildren(section(TABS.find(([id]) => id === activeTab), views[activeTab].render()));
    if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
  }

  // Правки со второго устройства не должны стирать то, что человек сейчас набирает прямо на странице.
  let waiting = false;
  function refresh() {
    if (main.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]), textarea')) {
      if (waiting) return;
      waiting = true;
      document.activeElement.addEventListener('blur', () => {
        waiting = false;
        setTimeout(render);
      }, { once: true });
      return;
    }
    render();
  }

  // Адрес #раздел или #раздел/вид/id: кнопка «Назад» и ссылки работают как обычно.
  function route() {
    const [tab, kind, id] = location.hash.slice(1).split('/');
    const known = TABS.some(([key]) => key === tab);
    activeTab = known ? tab : 'home';
    searchInput.value = '';
    app.target = id || '';
    app.limits = {};
    if (id) views[activeTab].reveal?.(kind, id);
    render();
    app.target = '';
    if (app.loadError) return;
    subnav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    const target = id && document.getElementById(`card-${kind}-${id}`);
    if (target) {
      target.scrollIntoView({ block: 'center' });
      (target.querySelector(':scope > summary') || target).focus({ preventScroll: true });
      target.classList.add('found');
    } else root.scrollTo(0, 0);
  }

  // Печать текущего раздела или всего проекта. Фото, хвосты списков и свёрнутые блоки готовятся заранее.
  async function print(all) {
    app.printing = all ? 'all' : 'one';
    render();
    core.notify('Готовлю печать…');
    await ready(main);
    core.notify('');
    root.print();
  }

  function askPrint() {
    if (activeTab === 'home') {
      print(true);
      return;
    }
    const all = el('input', { type: 'radio', name: 'print-mode', id: 'print-all' });
    const one = el('input', { type: 'radio', name: 'print-mode', id: 'print-one' });
    one.checked = true;
    const [, title] = TABS.find(([id]) => id === activeTab);
    openDialog('Печать или PDF', [
      el('label', { class: 'check' }, one, `Раздел «${title}»`), el('label', { class: 'check' }, all, 'Весь проект'),
      el('p', { class: 'muted' }, 'Чтобы получить PDF, выберите в окне печати «Сохранить как PDF».'),
    ], 'Печать', () => {
      // Окно печати открывается после закрытия диалога.
      setTimeout(() => print(all.checked));
    });
  }

  Object.assign(app, { render, refresh, route, print });

  document.getElementById('side-actions').append(
    iconButton('print', 'Печать', askPrint, { text: 'Печать', id: 'print' }),
    iconButton('export', 'Экспорт', () => views.data.exportProject(true), { text: 'Экспорт', id: 'export' }),
    iconButton('import', 'Импорт', () => fileInput.click(), { text: 'Импорт', id: 'import' }));
  document.getElementById('top-add').append(iconButton('plus', 'Записать', () => views.home.quickAdd(), { text: 'Записать', id: 'add', class: 'icon-button primary' }));
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    if (file) views.data.importFile(file);
    fileInput.value = '';
  });

  searchInput.addEventListener('input', render);
  document.getElementById('search-form').addEventListener('submit', (event) => event.preventDefault());

  // При печати раскрываем свёрнутое, затем возвращаем как было.
  root.addEventListener('beforeprint', () => {
    // Печать из меню браузера: длинные списки показываем целиком.
    if (!app.printing && document.body.dataset.print !== 'sheet' && !app.loadError) {
      app.printing = 'one';
      render();
    }
    for (const node of main.querySelectorAll('details:not([open])')) {
      node.dataset.closed = '';
      node.open = true;
    }
  });
  root.addEventListener('afterprint', () => {
    delete document.body.dataset.print;
    for (const node of main.querySelectorAll('details[data-closed]')) {
      delete node.dataset.closed;
      node.open = false;
    }
    if (app.printing) {
      app.printing = false;
      setTimeout(render);
    }
  });

  root.addEventListener('hashchange', route);

  // Изменения из другой вкладки подхватываем сразу, чтобы вкладки не затирали друг друга.
  root.addEventListener('storage', (event) => {
    if (event.key !== storage.KEY && event.key !== null) return;
    if (event.newValue === app.storedText) return;
    const loaded = storage.load(() => root.localStorage);
    Object.assign(app, { state: loaded.state, loadError: loaded.error, storedText: loaded.raw });
    refresh();
  });

  if (root.isSecureContext && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // В разделе «Данные» состояние обмена описано подробно: оно не должно расходиться с шапкой.
  let settled = sync.status.phase;
  sync.onStatus(() => {
    renderSync();
    const { phase } = sync.status;
    if (phase === 'busy' || phase === settled) return;
    settled = phase;
    if (activeTab === 'data' && !searchInput.value) refresh();
  });
  route();
  sync.start();
  // Фото из черновика и из второй версии записи, которую правили оба, ещё могут понадобиться.
  const reserved = [core.draft()?.record, ...(core.meta().conflicts || []).map(({ lost }) => lost)].flatMap((record) => record?.files || []);
  if (!app.loadError) root.Rem.files.clean(app.state, reserved).catch(() => {});
})(globalThis);
