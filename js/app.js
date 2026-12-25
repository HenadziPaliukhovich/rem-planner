// Каркас страницы: меню, адреса разделов, поиск, печать, импорт и экспорт.
(function (root) {
  'use strict';

  const { el, button, confirmDialog, openDialog, download, ready } = root.Rem.ui;
  const storage = root.Rem.storage;
  const views = root.Rem.views;
  const core = root.Rem.core;
  const { app, today, showDate } = core;

  // Группа меню: название и разделы [id, название].
  const GROUPS = [
    ['Сводка', [['home', 'Сводка']]],
    ['Работы', [['stages', 'Этапы'], ['timeline', 'Сроки'], ['checks', 'Скрытые работы'], ['lists', 'Чек-листы']]],
    ['Деньги', [['budget', 'Бюджет'], ['expenses', 'Расходы'], ['payments', 'План платежей']]],
    ['Материалы', [['materials', 'Материалы'], ['calc', 'Расчёты']]],
    ['Люди', [['contacts', 'Контакты'], ['orders', 'Наряды']]],
    ['Документы', [['documents', 'Документы']]],
    ['Качество', [['defects', 'Дефекты'], ['risks', 'Риски'], ['decisions', 'Решения']]],
    ['Дневник', [['diary', 'Дневник'], ['report', 'Отчёт за неделю']]],
    ['Дом', [['rooms', 'Помещения'], ['plan', 'План']]],
    ['Данные', [['data', 'Данные'], ['log', 'История']]],
  ];
  const TABS = GROUPS.flatMap(([, tabs]) => tabs);
  // Что входит в печать всего проекта.
  const NOT_PRINTED = ['home', 'calc', 'data', 'log', 'report'];

  const main = document.getElementById('main');
  const nav = document.getElementById('tabs');
  const subnav = document.getElementById('subtabs');
  const searchInput = document.getElementById('search');
  const fileInput = document.getElementById('import-file');
  let activeTab = 'home';
  let printing = false;

  // Пока сохранённые данные не читаются, правка закрыта, чтобы их не затереть.
  function renderRecovery() {
    const actions = app.storedText === null ? [] : [
      button('Скачать сохранённые данные', () => download(app.storedText, 'rem-planner-damaged.json'), { id: 'save-damaged' }),
      button('Начать заново', () => confirmDialog('Начать заново?',
        'Сохранённые данные будут удалены. Сначала скачайте их.', 'Удалить и начать', () => core.commit(app.state)),
      { id: 'start-over', class: 'danger' }),
    ];
    return el('section', { class: 'active' },
      el('h2', {}, 'Данные не открылись'),
      el('p', {}, `${app.loadError}. Ничего не изменено. Можно импортировать рабочую копию.`),
      el('div', { class: 'actions' }, ...actions));
  }

  const section = ([id, title], content) => el('section', { id, class: 'active' }, el('h2', {}, title), ...content.filter(Boolean));
  const navLink = (id, text, current, prefix) => el('a', { href: `#${id}`, id: `${prefix}-${id}`, 'aria-current': current ? 'page' : undefined }, text);

  function render() {
    const focusedId = document.activeElement?.id;
    const locked = app.loadError !== '';
    const query = searchInput.value;
    const group = GROUPS.find(([, tabs]) => tabs.some(([id]) => id === activeTab));
    delete document.body.dataset.print;
    for (const id of ['export', 'print', 'search']) document.getElementById(id).disabled = locked;
    document.getElementById('print-title').textContent = [app.state.settings[0].title, `Отчёт на ${showDate(today())}`].filter(Boolean).join('. ');
    nav.replaceChildren(...(locked ? [] : GROUPS.map((item) => navLink(item[1][0][0], item[0], item === group && !query, 'group'))));
    subnav.replaceChildren(...(locked || query || group[1].length === 1 ? [] : group[1].map(([id, title]) => navLink(id, title, id === activeTab, 'tab'))));
    if (locked) main.replaceChildren(renderRecovery());
    else if (printing) main.replaceChildren(...TABS.filter(([id]) => !NOT_PRINTED.includes(id)).map((tab) => section(tab, views[tab[0]].render())));
    else if (query) main.replaceChildren(section(['found', 'Поиск'], views.home.renderSearch(query)));
    else main.replaceChildren(section(TABS.find(([id]) => id === activeTab), views[activeTab].render()));
    if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
  }

  // Адрес #раздел или #раздел/вид/id: кнопка «Назад» и ссылки работают как обычно.
  function route() {
    const [tab, kind, id] = location.hash.slice(1).split('/');
    const known = TABS.some(([key]) => key === tab);
    activeTab = known ? tab : 'home';
    searchInput.value = '';
    if (id) views[activeTab].reveal?.(kind, id);
    render();
    if (app.loadError) return;
    nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    const target = id && document.getElementById(`card-${kind}-${id}`);
    if (target) {
      target.scrollIntoView({ block: 'center' });
      (target.querySelector(':scope > summary') || target).focus({ preventScroll: true });
      target.classList.add('found');
    } else root.scrollTo(0, 0);
  }

  // Печать текущего раздела или всего проекта. Фото и свёрнутые блоки готовятся заранее.
  async function print(all) {
    printing = all;
    render();
    await ready(main);
    root.print();
  }

  app.render = render;
  app.route = route;
  app.print = print;

  document.getElementById('export').addEventListener('click', () => views.data.exportProject(true));
  document.getElementById('import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    if (file) views.data.importFile(file);
    fileInput.value = '';
  });
  document.getElementById('print').addEventListener('click', () => {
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
  });

  searchInput.addEventListener('input', render);
  document.getElementById('search-form').addEventListener('submit', (event) => event.preventDefault());

  // При печати раскрываем свёрнутое, затем возвращаем как было.
  root.addEventListener('beforeprint', () => {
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
    if (printing) {
      printing = false;
      setTimeout(render);
    }
  });

  root.addEventListener('hashchange', route);

  // Изменения из другой вкладки подхватываем сразу, чтобы вкладки не затирали друг друга.
  root.addEventListener('storage', (event) => {
    if (event.key !== storage.KEY && event.key !== null) return;
    const loaded = storage.load(() => root.localStorage);
    Object.assign(app, { state: loaded.state, loadError: loaded.error, storedText: loaded.raw });
    core.notify('');
    render();
  });

  if (root.isSecureContext && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  route();
  if (!app.loadError) root.Rem.files.clean(app.state).catch(() => {});
})(globalThis);
