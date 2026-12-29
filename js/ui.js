// Построение элементов и диалоги. Текст попадает на страницу только как textContent.
(function (root) {
  'use strict';

  const { STAGES, MAX_FILES, maxLength, parseMoney, parseNumber, checkFields, titleOf } = root.Rem.model;
  const files = root.Rem.files;
  // Откуда формы берут записи для ссылок. Заполняется в core.js.
  const source = { state: null, newId: null };

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
      else if (value !== false && value !== undefined) node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.filter((child) => child !== null && child !== undefined));
    return node;
  }

  const button = (text, onclick, props = {}) => el('button', { type: 'button', onclick, ...props }, text);

  // Значки рисуются линиями на поле 24×24 и берут цвет текста.
  const ICONS = {
    home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6',
    works: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
    money: 'M3 7h18v12H3zM3 7l12-3v3M16 13h2',
    supply: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    people: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-4 2.5-6 6-6s6 2 6 6M16 5.5a3 3 0 010 5M17.5 14.5c2.3.7 3.5 2.5 3.5 5.5',
    documents: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
    quality: 'M12 4l9 16H3zM12 10v4M12 17v.5',
    diary: 'M5 4h12a2 2 0 012 2v14H7a2 2 0 01-2-2zM5 18a2 2 0 012-2h12M9 8h6',
    house: 'M4 4h16v16H4zM4 12h7M11 4v10M15 20v-6h5',
    data: 'M5 6c0-4 14-4 14 0s-14 4-14 0zM5 6v12c0 4 14 4 14 0V6M5 12c0 4 14 4 14 0',
    plus: 'M12 5v14M5 12h14',
    more: 'M5 7h14M5 12h14M5 17h14',
    edit: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
    trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5',
    camera: 'M4 8h4l1.5-3h5L16 8h4v11H4zM12 16.5a3.2 3.2 0 100-6.4 3.2 3.2 0 000 6.4z',
    print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z',
    export: 'M12 15V4M8 8l4-4 4 4M5 14v6h14v-6',
    import: 'M12 4v11M8 11l4 4 4-4M5 14v6h14v-6',
    sync: 'M5 12a7 7 0 0112-5l2 2M19 5v4h-4M19 12a7 7 0 01-12 5l-2-2M5 19v-4h4',
    offline: 'M4 4l16 16M8 8a5 5 0 00-1 9.5h10M11 6a5 5 0 016 4.5 4 4 0 013 5.5',
    alert: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 8v5M12 16v.5',
    check: 'M5 13l4 4L19 7',
    close: 'M6 6l12 12M18 6L6 18',
  };
  function icon(name) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true', focusable: 'false' })) node.setAttribute(key, value);
    path.setAttribute('d', ICONS[name]);
    node.append(path);
    return node;
  }

  // Кнопка со значком: label читает экранный диктор, text видят все.
  function iconButton(name, label, onclick, { text = '', ...props } = {}) {
    const node = button('', onclick, { class: 'icon-button', 'aria-label': label, title: text ? undefined : label, ...props });
    node.append(icon(name), ...(text ? [el('span', {}, text)] : []));
    return node;
  }

  function select(options, value, props = {}) {
    const node = el('select', props, ...options.map(([key, title]) => el('option', { value: key }, title)));
    node.value = value;
    return node;
  }

  // Модальное окно. onSubmit возвращает false, чтобы оставить окно открытым,
  // или бросает ошибку: её текст виден прямо в окне. Фокус возвращается на открывшую кнопку, даже если список перерисован.
  // isDirty — есть ли несохранённый ввод: тогда закрытие переспрашивается.
  // onDone — после сохранения, onClose — при любом закрытии. extra — дополнительная кнопка внизу слева.
  function openDialog(title, body, submitText, onSubmit, { danger = false, isDirty = () => false, wide = false, extra = null, onDone = () => {}, onClose = () => {} } = {}) {
    const openerId = document.activeElement?.id;
    const dialog = el('dialog', { 'aria-labelledby': 'dialog-title', class: wide ? 'wide' : '' });
    const problem = el('p', { class: 'error', role: 'alert' });
    const cancel = () => {
      if (!isDirty() || root.confirm('Закрыть без сохранения? Введённое пропадёт.')) dialog.close();
    };
    const submit = submitText && el('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, submitText);
    const form = el('form', {
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        problem.textContent = '';
        if (!submit) return;
        submit.disabled = true;
        try {
          if (await onSubmit() !== false) {
            onDone();
            dialog.close();
          }
        } catch (error) {
          problem.textContent = error.message;
        }
        submit.disabled = false;
      },
    },
    el('h2', { id: 'dialog-title' }, title),
    ...body,
    problem,
    el('div', { class: 'actions dialog-actions' }, submit || null, button(submit ? 'Отмена' : 'Закрыть', cancel), extra));
    // Второй подряд Esc или «Назад» на телефоне браузер запретить не даёт: окно закроется, даже если есть ввод.
    let forced = false;
    dialog.addEventListener('cancel', (event) => {
      // Такое же событие приходит от поля файла, когда камеру или выбор файла закрыли без снимка.
      if (event.target !== dialog) return;
      forced = !event.cancelable;
      if (forced) return;
      event.preventDefault();
      cancel();
    });
    dialog.addEventListener('close', () => {
      if (forced && isDirty()) {
        forced = false;
        dialog.showModal();
        cancel();
        return;
      }
      dialog.remove();
      onClose();
      if (openerId) document.getElementById(openerId)?.focus();
    });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  const confirmDialog = (title, text, submitText, onConfirm) =>
    openDialog(title, [el('p', {}, text)], submitText, onConfirm, { danger: true });

  // Записи, на которые можно сослаться из поля: [id, название].
  // Уже выбранная остаётся в списке, даже если её тип с тех пор сменили: иначе сохранение молча убрало бы ссылку.
  function refOptions(field, ownId, value = '') {
    if (field.kind === 'stages') return STAGES.filter(({ id }) => id !== ownId).map(({ id, title }) => [id, title]);
    return source.state()[field.kind]
      .filter((record) => record.id !== ownId && (!field.types || field.types.includes(record.type) || record.id === value))
      .map((record) => [record.id, titleOf(field.kind, record).slice(0, 80)]);
  }

  async function showFile(file) {
    const url = await files.url(file.id).catch(() => null);
    if (!url) {
      openDialog(file.name, [el('p', {}, root.Rem.sync?.linked() ? 'Файл ещё не загружен на сервер с того устройства, где его добавили, или сейчас нет связи. Попробуйте позже.'
        : 'Файла нет на этом устройстве. Импортируйте с объединением полную копию с того устройства, где он добавлен.')]);
      return;
    }
    if (file.type === 'application/pdf') {
      openDialog(file.name, [el('p', {}, el('a', { href: url, target: '_blank', rel: 'noopener' }, 'Открыть PDF')),
        el('p', {}, el('a', { href: url, download: file.name }, 'Скачать'))]);
      return;
    }
    openDialog(file.name, [el('img', { src: url, alt: file.name, class: 'photo' }),
      el('p', {}, el('a', { href: url, download: file.name.replace(/\.\w+$/, '') + '.jpg' }, 'Скачать'))], '', null, { wide: true });
  }

  // Миниатюра фото или кнопка PDF.
  function fileButton(file, prefix) {
    const node = button('', () => showFile(file), { class: 'thumb', id: `${prefix}-${file.id}`, 'aria-label': `Открыть ${file.name}` });
    if (file.type === 'application/pdf') {
      node.append(el('span', {}, `PDF: ${file.name}`));
      return node;
    }
    const image = el('img', { alt: '' });
    node.append(image);
    const load = (small) => files.url(file.id, small).then(async (url) => {
      if (!url) throw new Error('missing');
      image.src = url;
      await image.decode();
    }).catch(() => node.replaceChildren(el('span', {}, 'Фото пока нет на этом устройстве')));
    node.show = () => { node.loading ||= load(true); };
    // На бумаге уменьшенный снимок выглядит размытым.
    node.full = () => load(false);
    // Пока фото за экраном, оно не загружается: в длинном списке их сотни.
    seen.observe(node);
    return node;
  }

  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      target.show();
    }
  }, { rootMargin: '400px' });

  // Печать ждёт загрузки всех фото.
  const ready = (container) => Promise.all([...container.querySelectorAll('.thumb')].map((node) => node.full?.()));

  // Поля формы: у каждого элемент node и функция read().
  function filesInput(field, value, props) {
    let list = [...value];
    let busy = 0;
    const box = el('div', { class: 'thumbs' });
    const status = el('span', { role: 'status' });
    const show = () => box.replaceChildren(...list.map((file) => el('span', { class: 'thumb-edit' },
      fileButton(file, 'form-file'),
      button('Убрать', () => {
        list = list.filter(({ id }) => id !== file.id);
        show();
      }, { 'aria-label': `Убрать ${file.name}` }))));
    async function take(from) {
      const chosen = [...from.files];
      from.value = '';
      busy += 1;
      status.className = '';
      status.textContent = 'Сохраняю файлы…';
      const problems = [];
      for (const file of chosen) {
        try {
          if (list.length >= MAX_FILES) throw new Error(`Не больше ${MAX_FILES} файлов в одной записи`);
          list = [...list, await files.add(file, source.newId())];
        } catch (error) {
          problems.push(error.message);
        }
      }
      busy -= 1;
      status.className = problems.length ? 'error' : '';
      status.textContent = problems.join('. ');
      show();
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const input = el('input', { ...props, type: 'file', multiple: true, accept: 'image/*,application/pdf', class: 'file-input', onchange: () => take(input) });
    // Отдельная кнопка камеры: на телефоне сразу открывает съёмку, на компьютере не нужна.
    const camera = el('input', { type: 'file', accept: 'image/*', capture: 'environment', id: `${props.id}-camera`, 'aria-label': 'Открыть камеру', class: 'file-input', onchange: () => take(camera) });
    const label = (target, name, text, modifier) => el('label', { for: target.id, class: `button ${modifier}` }, icon(name), text);
    const node = el('div', { class: 'file-field' }, input, camera,
      el('div', { class: 'actions' }, label(camera, 'camera', 'Снять', 'camera-only'), label(input, 'import', 'Выбрать файлы', '')), status, box);
    show();
    return {
      focus: input,
      node,
      read: () => {
        if (busy) throw new Error('Подождите: файлы ещё сохраняются');
        return list;
      },
    };
  }

  function refsInput(field, value, props, ownId) {
    const boxes = refOptions(field, ownId).map(([id, title]) => {
      const box = el('input', { type: 'checkbox', value: id });
      box.checked = value.includes(id);
      return [box, el('label', { class: 'check' }, box, title)];
    });
    return {
      node: el('div', { ...props, class: 'checks', role: 'group', 'aria-label': field.label, tabindex: -1 },
        ...(boxes.length ? boxes.map(([, label]) => label) : [el('span', { class: 'muted' }, 'Пока не из чего выбрать')])),
      read: () => boxes.filter(([box]) => box.checked).map(([box]) => box.value),
    };
  }

  const showNumber = (value) => String(value || '').replace('.', ',');

  function createInput(field, value, ownId) {
    const props = { id: `field-${field.name}`, 'aria-describedby': `error-${field.name}` };
    if (field.type === 'files') return filesInput(field, value, props);
    if (field.type === 'refs') return refsInput(field, value, props, ownId);
    if (field.type === 'select' || field.type === 'ref') {
      const options = field.type === 'select' ? field.options : [['', '—'], ...refOptions(field, ownId, value)];
      // Ссылка на удалённую запись показывается как пустая.
      const known = options.some(([key]) => key === value);
      const node = select(options, known ? value : '', props);
      return { node, read: () => node.value };
    }
    if (field.type === 'textarea') {
      const node = el('textarea', { ...props, rows: 3, maxlength: maxLength(field) });
      node.value = value;
      return { node, read: () => node.value };
    }
    const byType = {
      text: { type: field.input || 'text', maxlength: maxLength(field), list: field.list && `list-${field.name}` },
      url: { type: 'url', maxlength: maxLength(field), placeholder: 'https://' },
      date: { type: 'date', min: '1900-01-01', max: '9999-12-31' },
      money: { type: 'text', inputmode: 'decimal', placeholder: '0,00' },
      number: { type: 'text', inputmode: 'decimal', placeholder: '0' },
      rate: { type: 'text', inputmode: 'decimal', placeholder: 'не задан' },
      percent: { type: 'text', inputmode: 'numeric' },
    };
    const input = el('input', { ...props, ...byType[field.type] });
    if (['money', 'number', 'rate'].includes(field.type)) input.value = showNumber(value);
    else input.value = value === null ? '' : value;
    const list = field.list && el('datalist', { id: `list-${field.name}` },
      ...source.state()[field.list].map((record) => el('option', { value: record.title })));
    return {
      focus: input,
      node: list ? el('div', {}, input, list) : input,
      read: () => {
        if (field.type === 'money') return parseMoney(input.value);
        if (field.type === 'number' || field.type === 'rate') return parseNumber(input.value);
        if (field.type === 'percent') return input.value.trim() === '' ? null : parseNumber(input.value);
        // Недописанная дата даёт пустое value, поэтому отличаем её от очищенной. Год «26» браузер понимает как 0026.
        return input.validity.badInput || input.validity.rangeUnderflow ? 'invalid' : input.value;
      },
    };
  }

  // onSave получает уже проверенную запись. Скрытые поля сохраняют прежние значения.
  // quick — имена полей, которые видны сразу; остальные убраны под «Ещё поля».
  // onInput получает введённое при каждом изменении: так черновик переживает закрытие вкладки.
  function recordDialog(fields, title, initial, onSave, { submitText = 'Сохранить', intro = '', askReason = false, quick = null, onInput = null, ...options } = {}) {
    const all = fields.filter((field) => field.form !== false);
    const shown = quick ? [...quick.map((name) => all.find((field) => field.name === name)), ...all.filter((field) => !quick.includes(field.name))] : all;
    const inputs = {};
    const messages = {};
    const rows = {};
    const body = shown.map((field) => {
      inputs[field.name] = createInput(field, initial[field.name], initial.id);
      messages[field.name] = el('span', { class: 'error', id: `error-${field.name}` });
      rows[field.name] = el('div', { class: 'field' },
        field.type === 'refs' ? el('span', {}, field.label)
          : el('label', { for: `field-${field.name}` }, field.label + (field.required ? ' *' : '')),
        inputs[field.name].node,
        messages[field.name]);
      return rows[field.name];
    });
    const focusOf = (name) => inputs[name].focus || inputs[name].node;
    // Поля, которые нужны не для всех типов записи.
    const type = inputs.type?.node;
    const toggle = () => shown.filter((field) => field.only)
      .forEach((field) => { rows[field.name].hidden = !field.only.includes(type.value); });
    if (type) {
      type.addEventListener('change', toggle);
      toggle();
    }
    const reason = askReason && el('input', { type: 'text', id: 'field-reason', maxlength: 200 });
    if (reason) body.push(el('div', { class: 'field' }, el('label', { for: 'field-reason' }, 'Причина изменения (попадёт в историю)'), reason));
    const more = quick && el('details', { class: 'more-fields' }, el('summary', {}, 'Ещё поля'), ...body.splice(quick.length));
    if (more) body.push(more);
    if (intro) body.unshift(el('p', { class: 'muted' }, intro));
    const readAll = () => ({ ...initial, ...Object.fromEntries(shown.map((field) => [field.name, inputs[field.name].read()])) });
    const snapshot = () => {
      try {
        return JSON.stringify(readAll());
      } catch {
        return '';
      }
    };
    const before = snapshot();
    const dialog = openDialog(title, body, submitText, () => {
      const { record, errors } = checkFields(fields, readAll());
      for (const name of Object.keys(inputs)) {
        messages[name].textContent = errors[name] || '';
        focusOf(name).setAttribute('aria-invalid', String(name in errors));
      }
      const [firstError] = Object.keys(errors);
      if (firstError) {
        rows[firstError].hidden = false;
        if (more?.contains(rows[firstError])) more.open = true;
        focusOf(firstError).focus();
        return false;
      }
      return onSave(record, reason ? reason.value.trim() : '');
    }, { isDirty: () => snapshot() !== before, ...options });
    if (onInput) {
      const keep = () => {
        const text = snapshot();
        if (text && text !== before) onInput(JSON.parse(text));
      };
      dialog.addEventListener('input', keep);
      dialog.addEventListener('change', keep);
    }
    return dialog;
  }

  function download(content, name, type = 'application/json') {
    const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  root.Rem.ui = { source, el, button, icon, iconButton, select, openDialog, confirmDialog, recordDialog, fileButton, ready, download };
})(globalThis);
