// Материалы, расчёты, контакты и наряды.
(function (root) {
  'use strict';

  const { el, button, select, recordDialog, download } = root.Rem.ui;
  const calc = root.Rem.calc;
  const { CURRENCIES, FIELDS, optionsOf, parseNumber } = root.Rem.model;
  const { csv } = root.Rem.exporter;
  const core = root.Rem.core;
  const { app, today, showDate, showMoney, showNumber, showSums, stageTitle, optionTitle, refTitle,
    empty, fact, card, cards, row, addButton, editButton, statusSelect } = core;

  // --- Материалы ---

  // Покупка одной записью меняет остаток и попадает в журнал расходов.
  function buy(item) {
    const need = calc.materialNeed(item);
    const names = ['date', 'amount', 'currency', 'budgetId', 'contactId', 'files'];
    const fields = [
      { name: 'qty', label: `Сколько куплено, ${item.unit || 'ед.'}`, type: 'number' },
      ...FIELDS.expenses.filter((field) => names.includes(field.name)),
      { ...FIELDS.materials.find((field) => field.name === 'status'), label: 'Где материал' },
    ];
    recordDialog(fields, `Покупка: ${item.title}`, {
      qty: need.qty, date: today(), amount: need.amount, currency: item.currency, budgetId: '', contactId: item.contactId, files: [], status: 'stock',
    }, ({ qty, status, ...expense }) => {
      if (!qty) throw new Error('Укажите, сколько куплено.');
      // Пока окно было открыто, покупку мог записать и второй человек.
      core.adopt();
      const { bought } = app.state.materials.find(({ id }) => id === item.id) || item;
      core.change([
        { kind: 'materials', id: item.id, record: { bought: Math.round((bought + qty) * 1000) / 1000, status } },
        { kind: 'expenses', id: core.newId(), record: { ...expense, title: `${item.title}, ${showNumber(qty)} ${item.unit}`.slice(0, 200), category: 'materials', stageId: item.stageId } },
      ]);
    }, { submitText: 'Записать покупку', intro: 'Сумма попадёт в расходы, количество — в «Куплено».' });
  }

  function materialsCsv(list) {
    download(csv([['Материал', 'Этап', 'Единица', 'Нужно', 'Куплено', 'Израсходовано', 'Остаток', 'Докупить', 'Цена', 'Валюта', 'Статус', 'Поставщик', 'Нужно к', 'Ссылка'],
      ...list.map((item) => [item.title, stageTitle(item.stageId), item.unit, item.qty, item.bought, item.used, calc.materialRest(item),
        calc.materialNeed(item).qty, item.price, item.currency, optionTitle('materials', 'status', item.status), refTitle('contacts', item.contactId),
        item.due && showDate(item.due), item.link])]), `rem-planner-materials-${today()}.csv`, 'text/csv');
  }

  function renderMaterials() {
    const all = app.state.materials;
    const add = addButton('materials', 'Добавить материал', 'Новый материал');
    if (!all.length) return [core.blankState('supply', 'Материалов пока нет', 'Что купить, сколько, к какому дню и у кого. Количество поможет посчитать раздел «Расчёты».', add,
      button('Открыть расчёты', () => core.go('calc'), { id: 'open-calc' }))];
    const list = core.filtered('materials', all).sort(core.byDate('due'));
    const need = list.map((item) => ({ amount: calc.materialNeed(item).amount, currency: item.currency }));
    return [
      row(add, button('Excel (.csv)', () => materialsCsv(list), { id: 'export-materials' })),
      core.filterBar('materials', [['status', 'Статус', optionsOf('materials', 'status')], core.stageFilter]),
      el('p', {}, `Позиций: ${list.length}. Докупить на ${showSums(calc.sumByCurrency(need, CURRENCIES))}.`),
      cards(list.map((item) => {
        const unit = ` ${item.unit}`;
        const rest = calc.materialRest(item);
        const more = calc.materialNeed(item).qty;
        const over = item.qty > 0 && item.used > item.qty;
        return card('materials', item, [
          fact('Этап', stageTitle(item.stageId)),
          fact('Нужно / куплено / израсходовано', `${showNumber(item.qty)} / ${showNumber(item.bought)} / ${showNumber(item.used)}${unit}`),
          more ? fact('Докупить', showNumber(more) + unit) : null,
          rest < 0 ? el('p', { class: 'fact over' }, `Израсходовано больше, чем куплено, на ${showNumber(-rest)}${unit}: проверьте записи`)
            : item.bought ? fact('Остаток', showNumber(rest) + unit) : null,
          over ? el('p', { class: 'fact over' }, `Перерасход против расчёта: ${showNumber(Math.round((item.used - item.qty) * 1000) / 1000)}${unit}`) : null,
          fact('Цена', item.price ? `${showMoney(item.price)} ${item.currency} за ${item.unit || 'ед.'}` : ''),
          fact('Нужно к', item.due && showDate(item.due)),
          fact('Поставщик', refTitle('contacts', item.contactId)),
          fact('Заметка', item.note),
          core.link(item.link, 'Открыть товар'),
        ], [statusSelect('materials', item), button('Купить', () => buy(item), { id: `buy-${item.id}`, class: more ? 'primary' : '' }),
          editButton('materials', item, 'Изменить материал')],
        over || rest < 0 || ((calc.isToBuy(item) || ['ordered', 'transit'].includes(item.status)) && item.due && item.due < today()) ? 'overdue' : item.status === 'used' ? 'done' : '');
      })),
    ];
  }

  // --- Расчёты ---

  const calcState = { id: calc.CALCULATORS[0].id, values: {} };

  function renderCalc() {
    const current = calc.CALCULATORS.find((item) => item.id === calcState.id);
    const values = calcState.values[current.id] ||= Object.fromEntries(current.fields.map((field) => [field.name, String(field.def).replace('.', ',')]));
    const output = el('div', { id: 'calc-result', role: 'status' });
    const show = () => {
      const numbers = Object.fromEntries(current.fields.map((field) => [field.name, parseNumber(values[field.name])]));
      if (Object.values(numbers).some(Number.isNaN)) {
        output.replaceChildren(el('p', { class: 'error' }, 'Введите числа от 0.'));
        return;
      }
      const rows = calc.calculate(current.id, numbers);
      if (!rows) {
        output.replaceChildren(empty('Заполните размеры.'));
        return;
      }
      output.replaceChildren(...rows.map((item) => el('p', {}, el('b', {}, `${item.label}: `), `${showNumber(item.value)} ${item.unit} `,
        item.title && item.value ? button('В материалы', () => core.openNew('materials', 'Новый материал',
          { title: item.title, unit: item.unit, qty: item.value, stageId: current.stageId }), { id: `calc-add-${current.id}` }) : null)));
    };
    const rooms = app.state.rooms.filter((room) => room.w && room.h);
    const hasArea = current.fields.some((field) => field.name === 'area');
    const pick = rooms.length && hasArea ? el('div', { class: 'field' }, el('label', { for: 'calc-room' }, 'Взять площадь из помещения'),
      select([['', '—'], ...rooms.flatMap((room) => {
        const sizes = calc.roomSizes(room);
        return [[String(sizes.floor), `${room.title}: пол ${showNumber(sizes.floor)} м²`], [String(sizes.walls), `${room.title}: стены ${showNumber(sizes.walls)} м²`]];
      })], '', {
        id: 'calc-room',
        onchange: (event) => {
          if (!event.target.value) return;
          values.area = event.target.value.replace('.', ',');
          document.getElementById('calc-area').value = values.area;
          show();
        },
      })) : null;
    show();
    return [
      el('div', { class: 'field' }, el('label', { for: 'calc-type' }, 'Что считаем'),
        select(calc.CALCULATORS.map(({ id, title }) => [id, title]), current.id, {
          id: 'calc-type',
          onchange: (event) => {
            calcState.id = event.target.value;
            app.render();
          },
        })),
      pick,
      el('div', { class: 'grid' }, ...current.fields.map((field) => {
        const input = el('input', {
          id: `calc-${field.name}`, type: 'text', inputmode: 'decimal',
          oninput: () => {
            values[field.name] = input.value;
            show();
          },
        });
        input.value = values[field.name];
        return el('div', { class: 'field' }, el('label', { for: `calc-${field.name}` }, field.label), input);
      })),
      output,
      empty('Расчёт предварительный. Размеры блока, упаковки и кузова возьмите у продавца, расход по конструкции — из проекта.'),
    ];
  }

  // --- Контакты ---

  function renderContacts() {
    const { state } = app;
    const add = addButton('contacts', 'Добавить контакт', 'Новый контакт');
    if (!state.contacts.length) return [core.blankState('people', 'Контактов пока нет', 'Бригады, поставщики, карьеры, аренда техники, ведомства — с телефоном, оценкой и историей оплат.', add)];
    // Ближайшие первыми; без расстояния — в конце, по алфавиту.
    const list = core.filtered('contacts', state.contacts)
      .sort((a, b) => (a.distance || Infinity) - (b.distance || Infinity) || a.title.localeCompare(b.title, 'ru'));
    return [row(add), core.filterBar('contacts', [['type', 'Тип', optionsOf('contacts', 'type')], ['status', 'Статус', optionsOf('contacts', 'status')]]),
      empty('Сначала ближайшие к участку.'),
      cards(list.map((item) => {
        const orders = state.orders.filter((order) => order.contactId === item.id);
        const paid = calc.sumByCurrency(state.expenses.filter((expense) => expense.contactId === item.id), CURRENCIES);
        return card('contacts', item, [
          fact('Специальность или товар', item.specialty),
          item.phone ? fact('Телефон', core.phone(item.phone)) : null,
          fact('Адрес', item.address),
          fact('Расстояние', item.distance ? `${showNumber(item.distance)} км` : ''),
          fact('Доставка', item.delivery),
          fact('Моя оценка', item.rating && `${item.rating} из 5`),
          fact('Заплачено', paid.length ? showSums(paid) : ''),
          orders.length ? el('div', { class: 'fact' }, el('b', {}, 'Наряды:'), el('ul', {}, ...orders.map((order) => el('li', {},
            button(order.title, () => core.go('orders', 'orders', order.id), { class: 'link', id: `contact-order-${order.id}` }),
            ` — ${optionTitle('orders', 'status', order.status).toLowerCase()}`)))) : null,
          fact('Заметка', item.note),
          core.link(item.link, 'Сайт'),
        ], [editButton('contacts', item, 'Изменить контакт')], '', { badges: [core.badge(optionTitle('contacts', 'type', item.type)),
          item.status === 'active' ? core.badge('Работаем', 'good') : core.badge(optionTitle('contacts', 'status', item.status))] });
      }))];
  }

  // --- Наряды ---

  function printOrder(order, isAct) {
    const money = calc.orderMoney(order, app.state);
    const contact = app.state.contacts.find((item) => item.id === order.contactId);
    const line = (label, value) => el('p', {}, el('b', {}, `${label}: `), value || '____________________________');
    core.printSheet(el('h1', {}, isAct ? 'Акт приёмки выполненных работ' : 'Наряд-задание'),
      line('Объект', app.state.settings[0].title), line('Исполнитель', contact && [contact.title, contact.phone].filter(Boolean).join(', ')),
      line('Работа', order.title), line('Этап', stageTitle(order.stageId)), line('Состав и требования', order.scope),
      line('Объём', order.qty ? `${showNumber(order.qty)} ${order.unit}` : ''),
      line('Расценка', order.rate ? `${showMoney(order.rate)} ${order.currency} за ${order.unit || 'ед.'}` : ''),
      line('Стоимость', money.total ? `${showMoney(money.total)} ${order.currency}` : ''),
      line('Срок', order.due && showDate(order.due)),
      isAct ? line('Дата приёмки', order.accepted && showDate(order.accepted)) : null,
      isAct ? line('Замечания', order.remarks) : null,
      isAct ? line('Оплачено', `${showMoney(money.paid)} ${order.currency}`) : null,
      isAct ? line('Осталось оплатить', `${showMoney(Math.max(0, money.rest))} ${order.currency}`) : null,
      isAct && order.files.length ? el('div', { class: 'thumbs' }, ...order.files.map((file) => root.Rem.ui.fileButton(file, 'sheet'))) : null,
      core.signature('Исполнитель'), core.signature('Заказчик'),
      el('p', { class: 'muted' }, 'Форма для собственного учёта, договор подряда не заменяет.'));
  }

  function renderOrders() {
    const { state } = app;
    const template = select([['', 'Начать с шаблона…'], ...root.Rem.seeds.orders.map((item, index) => [String(index), item.title])], '', {
      id: 'order-template', 'aria-label': 'Шаблон наряда',
      onchange: () => {
        const { value } = template;
        template.value = '';
        if (value) core.openNew('orders', 'Новый наряд', root.Rem.seeds.orders[value]);
      },
    });
    const list = core.filtered('orders', state.orders).sort(core.byDate('due'));
    return [row(addButton('orders', 'Добавить наряд', 'Новый наряд'), template),
      state.orders.length ? core.filterBar('orders', [['status', 'Статус', optionsOf('orders', 'status')], core.stageFilter]) : core.blankState('people', 'Нарядов пока нет', 'Наряд — что сделать, сколько стоит и к какому сроку. Сначала добавьте исполнителя в «Контакты».'),
      cards(list.map((order) => {
        const money = calc.orderMoney(order, state);
        const cur = order.currency;
        const late = order.status !== 'accepted' && order.due && order.due < today();
        return card('orders', order, [
          fact('Исполнитель', refTitle('contacts', order.contactId)),
          fact('Этап', stageTitle(order.stageId)),
          fact('Состав', order.scope),
          fact('Объём', order.qty ? `${showNumber(order.qty)} ${order.unit} × ${showMoney(order.rate)} ${cur}` : ''),
          fact('Оплачено', `${showMoney(money.paid)} ${cur}`),
          money.other.length ? el('p', { class: 'fact over' }, `Не пересчитано без курса: ${showSums(calc.sumByCurrency(money.other, CURRENCIES))}`) : null,
          money.rest < 0 ? el('p', { class: 'fact over' }, `Переплата: ${showMoney(-money.rest)} ${cur}`) : fact('Осталось оплатить', `${showMoney(money.rest)} ${cur}`),
          fact('Срок', order.due && showDate(order.due) + (late ? ' — просрочено' : '')),
          fact('Принят', order.accepted && showDate(order.accepted)),
          fact('Замечания', order.remarks),
        ], [statusSelect('orders', order),
          button('Оплата', () => core.openNew('expenses', 'Оплата по наряду', {
            title: order.title, date: today(), amount: Math.max(0, money.rest), currency: cur, category: 'works', stageId: order.stageId,
            contactId: order.contactId, orderId: order.id, payment: order.status === 'accepted' ? 'final' : 'advance',
          }), { id: `pay-order-${order.id}` }),
          button('Наряд', () => printOrder(order, false), { id: `print-order-${order.id}`, 'aria-label': `Печать наряда: ${order.title}` }),
          button('Акт', () => printOrder(order, true), { id: `act-order-${order.id}`, 'aria-label': `Печать акта приёмки: ${order.title}` }),
          editButton('orders', order, 'Изменить наряд')],
        late ? 'overdue' : order.status === 'accepted' ? 'done' : '', { value: `${showMoney(money.total)} ${cur}` });
      }))];
  }

  Object.assign(root.Rem.views, { materials: { render: renderMaterials }, calc: { render: renderCalc }, contacts: { render: renderContacts }, orders: { render: renderOrders } });
})(globalThis);
