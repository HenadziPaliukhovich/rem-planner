// Помещения и план дома в масштабе.
(function (root) {
  'use strict';

  const { el, button, select, download } = root.Rem.ui;
  const calc = root.Rem.calc;
  const { MARKS, LAYERS, titleOf } = root.Rem.model;
  const core = root.Rem.core;
  const { app, today, showNumber, empty, fact, card, cards, row, addButton, editButton } = core;

  function renderRooms() {
    const { rooms } = app.state;
    const add = addButton('rooms', 'Добавить помещение', 'Новое помещение', nextPlace);
    if (!rooms.length) return [core.blankState('house', 'Помещений пока нет', 'По размерам посчитаются площади пола и стен, а помещение появится на плане.', add)];
    const total = rooms.reduce((sum, room) => sum + calc.roomSizes(room).floor, 0);
    return [row(add), el('p', {}, `Помещений: ${rooms.length}. Общая площадь: ${showNumber(Math.round(total * 100) / 100)} м².`),
      cards([...rooms].sort((a, b) => a.floor.localeCompare(b.floor, 'ru', { numeric: true })).map((room) => {
        const sizes = calc.roomSizes(room);
        const known = room.w && room.h;
        const defects = app.state.defects.filter((item) => item.roomId === room.id && ['open', 'doing'].includes(item.status)).length;
        return card('rooms', room, [
          fact('Этаж', room.floor),
          known ? fact('Размеры', `${showNumber(room.w)} × ${showNumber(room.h)} м, потолок ${showNumber(room.height)} м`) : fact('Размеры', 'не указаны'),
          known ? fact('Пол', `${showNumber(sizes.floor)} м²`) : null,
          known ? fact('Стены без проёмов', `${showNumber(sizes.walls)} м²`) : null,
          known ? fact('Периметр', `${showNumber(sizes.perimeter)} м`) : null,
          fact('Отделка', room.finish), fact('Дефектов в работе', defects ? String(defects) : ''),
        ], [editButton('rooms', room, 'Изменить помещение')]);
      }))];
  }

  // --- План ---

  const STEP = 0.1;
  const round = (value) => Math.round(value * 10) / 10;
  // На сенсорном экране план сначала прокручивается, а двигать предметы нужно разрешить.
  const view = { floor: '1', hidden: new Set(), moving: !root.matchMedia('(pointer: coarse)').matches };

  // Новое помещение встаёт справа от остальных на том же этаже.
  function nextPlace() {
    const rooms = app.state.rooms.filter((room) => room.floor === view.floor);
    return { floor: view.floor, x: rooms.length ? Math.max(...rooms.map((room) => round(room.x + room.w))) : 0 };
  }

  function svg(tag, props, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value);
    }
    node.append(...children.filter(Boolean));
    return node;
  }

  const label = (x, y, size, text, props = {}) =>
    svg('text', { x, y, 'font-size': size, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: '#23211f', 'font-family': 'sans-serif', ...props }, text);

  // Предмет можно тянуть мышью или пальцем, двигать стрелками и открыть нажатием или Enter.
  function movable(kind, item, name, ...shapes) {
    let start = null;
    const move = (x, y) => core.quietly(() => core.save(kind, item.id, { x: Math.max(0, round(x)), y: Math.max(0, round(y)) }));
    const edit = () => core.openEdit(kind, item);
    const group = svg('g', {
      id: `card-${kind}-${item.id}`, class: 'movable', tabindex: 0, role: 'button', 'aria-label': `${name}. Стрелки — двигать, Enter — изменить`,
      transform: `translate(${item.x} ${item.y})`,
      onpointerdown: (event) => {
        if (event.button !== 0) return;
        const scale = group.ownerSVGElement.getScreenCTM().a;
        start = { x: event.clientX, y: event.clientY, scale, dx: 0, dy: 0, moved: false };
        if (view.moving) group.setPointerCapture(event.pointerId);
      },
      onpointermove: (event) => {
        if (!start) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) start.moved = true;
        if (!start.moved || !view.moving) return;
        start.dx = Math.max(-item.x, round((event.clientX - start.x) / start.scale));
        start.dy = Math.max(-item.y, round((event.clientY - start.y) / start.scale));
        group.setAttribute('transform', `translate(${item.x + start.dx} ${item.y + start.dy})`);
      },
      onpointerup: () => {
        const done = start;
        start = null;
        if (!done) return;
        if (!done.moved) edit();
        else if (view.moving) move(item.x + done.dx, item.y + done.dy);
      },
      onpointercancel: () => {
        start = null;
        group.setAttribute('transform', `translate(${item.x} ${item.y})`);
      },
      onkeydown: (event) => {
        const by = event.shiftKey ? 1 : STEP;
        const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key] || [];
        if (dx !== undefined) {
          event.preventDefault();
          move(item.x + dx, item.y + dy);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          edit();
        }
      },
    }, svg('title', {}, name), ...shapes);
    return group;
  }

  function roomShape(room) {
    const size = Math.min(0.45, room.w / 6, room.h / 4);
    const middle = room.w / 2;
    const line = (y, text, scale = 1) => label(middle, y, size * scale, text);
    return movable('rooms', room, room.title,
      svg('rect', { width: room.w, height: room.h, fill: '#fff', stroke: '#23211f', 'stroke-width': 0.12 }),
      line(room.h / 2 - size, room.title.length > 18 ? `${room.title.slice(0, 17)}…` : room.title),
      line(room.h / 2 + size * 0.2, `${showNumber(calc.roomSizes(room).floor)} м²`),
      line(room.h / 2 + size * 1.3, `${showNumber(room.w)} × ${showNumber(room.h)}`, 0.8));
  }

  const COLORS = { openings: '#625c56', electric: '#8a5a00', plumbing: '#1f5fa3', heating: '#a3421f', furniture: '#2e6b3a', defects: '#b3261e' };

  function markShape(mark) {
    const type = MARKS.find((item) => item.id === mark.type);
    const color = COLORS[type.layer];
    const w = mark.w || type.w;
    const h = mark.h || type.h;
    const caption = mark.title || (type.sign ? '' : mark.type === 'furniture' || mark.type === 'stairs' ? type.title : '');
    const steps = mark.type === 'stairs' ? Array.from({ length: Math.min(40, Math.floor(Math.max(w, h) / 0.3)) }, (_, index) => {
      const at = (index + 1) * 0.3;
      return h >= w ? svg('line', { x1: 0, x2: w, y1: at, y2: at, stroke: color, 'stroke-width': 0.03 })
        : svg('line', { y1: 0, y2: h, x1: at, x2: at, stroke: color, 'stroke-width': 0.03 });
    }) : [];
    return movable('marks', mark, titleOf('marks', mark),
      // Невидимая область делает мелкие знаки удобными для пальца.
      svg('rect', { x: Math.min(0, w / 2 - 0.35), y: Math.min(0, h / 2 - 0.35), width: Math.max(w, 0.7), height: Math.max(h, 0.7), fill: 'transparent' }),
      type.sign ? svg('ellipse', { cx: w / 2, cy: h / 2, rx: w / 2, ry: h / 2, fill: '#fff', stroke: color, 'stroke-width': 0.04 })
        : svg('rect', { width: w, height: h, fill: mark.type === 'door' ? '#fff' : `${color}33`, stroke: color, 'stroke-width': 0.04 }),
      ...steps,
      type.sign ? label(w / 2, h / 2 + 0.01, Math.min(w, h) * (type.sign.length > 1 ? 0.5 : 0.65), type.sign, { fill: color }) : null,
      caption ? label(w / 2, type.sign || h < 0.5 ? h + 0.18 : h / 2, 0.22, caption, { fill: color }) : null);
  }

  function drawing(rooms, marks, floor = view.floor) {
    const all = [...rooms, ...marks];
    const right = Math.max(8, ...all.map((item) => item.x + item.w)) + 1;
    const bottom = Math.max(6, ...all.map((item) => item.y + item.h)) + 1;
    const grid = [];
    const width = Math.min(200, right);
    const height = Math.min(200, bottom);
    for (let x = 0; x <= width; x += 1) grid.push(svg('line', { x1: x, x2: x, y1: 0, y2: height, stroke: '#d8d2ca', 'stroke-width': x % 5 ? 0.01 : 0.03 }));
    for (let y = 0; y <= height; y += 1) grid.push(svg('line', { x1: 0, x2: width, y1: y, y2: y, stroke: '#d8d2ca', 'stroke-width': y % 5 ? 0.01 : 0.03 }));
    return svg('svg', { id: 'plan-svg', class: `plan ${view.moving ? 'moving' : ''}`, xmlns: 'http://www.w3.org/2000/svg', viewBox: `-0.2 -0.2 ${right + 0.2} ${bottom + 0.2}`, role: 'group', 'aria-label': `План, этаж ${floor}` },
      svg('rect', { x: -0.2, y: -0.2, width: right + 0.2, height: bottom + 0.2, fill: '#faf8f5' }),
      ...grid, ...rooms.map(roomShape), ...marks.map(markShape));
  }

  async function savePng() {
    const source = document.getElementById('plan-svg').cloneNode(true);
    const box = source.viewBox.baseVal;
    const scale = Math.min(100, 4000 / Math.max(box.width, box.height));
    source.setAttribute('width', box.width * scale);
    source.setAttribute('height', box.height * scale);
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(source))}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(box.width * scale);
    canvas.height = Math.round(box.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0);
    canvas.toBlob((blob) => download(blob, `rem-planner-plan-${today()}.png`), 'image/png');
  }

  function moving() {
    const box = el('input', {
      type: 'checkbox', id: 'plan-moving',
      onchange: () => {
        view.moving = box.checked;
        app.render();
      },
    });
    box.checked = view.moving;
    return el('label', { class: 'check' }, box, 'Двигать предметы, потянув за них');
  }

  // В печати всего проекта — каждый этаж и все слои, а не только то, что открыто на экране.
  function printedPlan(floors) {
    const { rooms, marks } = app.state;
    const noSize = rooms.filter((room) => !(room.w && room.h));
    return [
      ...floors.flatMap((floor) => [floors.length > 1 ? el('h3', {}, `Этаж ${floor}`) : null,
        el('div', { class: 'plan-box' }, drawing(rooms.filter((room) => room.floor === floor && room.w && room.h), marks.filter((mark) => mark.floor === floor), floor))]),
      noSize.length ? el('p', { class: 'muted' }, `Без размеров, поэтому не на плане: ${noSize.map((room) => room.title).join(', ')}.`) : null,
      marks.length ? el('h3', {}, 'Элементы') : null,
      cards(marks.map((mark) => el('li', { class: 'card' }, el('div', { class: 'card-body' }, el('p', { class: 'card-title' }, titleOf('marks', mark)),
        floors.length > 1 ? fact('Этаж', mark.floor) : null, fact('Дефект', core.refTitle('defects', mark.defectId)))))),
    ];
  }

  function renderPlan() {
    const { state } = app;
    const floors = [...new Set([...state.rooms, ...state.marks].map((item) => item.floor))].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
    if (floors.length && !floors.includes(view.floor)) [view.floor] = floors;
    const here = (item) => item.floor === view.floor;
    const layerOf = (mark) => MARKS.find((item) => item.id === mark.type).layer;
    const rooms = state.rooms.filter((room) => here(room) && room.w && room.h);
    const noSize = state.rooms.filter((room) => here(room) && !(room.w && room.h));
    const marks = state.marks.filter(here);
    const visible = marks.filter((mark) => !view.hidden.has(layerOf(mark)));
    if (app.printing === 'all' && floors.length) return printedPlan(floors);
    const add = select([['', 'Добавить элемент…'], ...MARKS.map(({ id, title }) => [id, title])], '', {
      id: 'add-marks', 'aria-label': 'Добавить элемент на план',
      onchange: () => {
        const type = MARKS.find((item) => item.id === add.value);
        add.value = '';
        if (type) core.openNew('marks', type.title, { type: type.id, w: type.w, h: type.h, floor: view.floor, x: 0.5, y: 0.5 });
      },
    });
    return [
      row(addButton('rooms', 'Добавить помещение', 'Новое помещение', nextPlace, 'add-plan-room'), add,
        floors.length > 1 ? select(floors.map((floor) => [floor, `Этаж ${floor}`]), view.floor, {
          id: 'plan-floor', 'aria-label': 'Этаж',
          onchange: (event) => {
            view.floor = event.target.value;
            app.render();
          },
        }) : null,
        rooms.length ? button('Сохранить картинку (PNG)', () => savePng().catch(() => core.notify('Не удалось сохранить картинку', true)), { id: 'export-plan' }) : null),
      el('div', { class: 'filters' }, moving()),
      el('div', { class: 'filters', role: 'group', 'aria-label': 'Слои' }, ...LAYERS.filter(([key]) => marks.some((mark) => layerOf(mark) === key)).map(([key, title]) => {
        const box = el('input', {
          type: 'checkbox', id: `layer-${key}`,
          onchange: () => {
            if (box.checked) view.hidden.delete(key);
            else view.hidden.add(key);
            app.render();
          },
        });
        box.checked = !view.hidden.has(key);
        return el('label', { class: 'check' }, box, title);
      })),
      noSize.length ? el('p', { class: 'muted' }, `Без размеров, поэтому не на плане: ${noSize.map((room) => room.title).join(', ')}.`) : null,
      el('div', { class: 'plan-box' }, drawing(rooms, visible)),
      empty('Клетка — 1 метр, шаг привязки — 10 см. Нажатие открывает размеры. С клавиатуры: Tab — выбрать, стрелки — двигать на 10 см, с Shift — на 1 м. Там же можно удалить.'),
      marks.length ? el('h3', {}, 'Элементы') : null,
      cards(marks.map((mark) => el('li', { class: 'card' },
        el('div', { class: 'card-body' }, el('p', { class: 'card-title' }, titleOf('marks', mark)), fact('Дефект', core.refTitle('defects', mark.defectId))),
        el('div', { class: 'actions' }, editButton('marks', mark, 'Изменить элемент'))))),
    ];
  }

  // При переходе к элементу показываем его этаж и слой.
  function reveal(kind, id) {
    const record = app.state[kind]?.find((item) => item.id === id);
    if (!record) return;
    view.floor = record.floor;
    if (kind === 'marks') view.hidden.delete(MARKS.find((item) => item.id === record.type).layer);
  }

  Object.assign(root.Rem.views, { rooms: { render: renderRooms }, plan: { render: renderPlan, reveal } });
})(globalThis);
