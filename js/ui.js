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

  function select(options, value, props = {}) {
    const node = el('select', props, ...options.map(([key, title]) => el('option', { value: key }, title)));
    node.value = value;
    return node;
  }

  // Модальное окно. onSubmit возвращает false, чтобы оставить окно открытым,
  // или бросает ошибку: её текст виден прямо в окне. Фокус возвращается на открывшую кнопку, даже если список перерисован.
  // isDirty — есть ли несохранённый ввод: тогда закрытие переспрашивается.
  function openDialog(title, body, submitText, onSubmit, { danger = false, isDirty = () => false, wide = false } = {}) {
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
          if (await onSubmit() !== false) dialog.close();
        } catch (error) {
          problem.textContent = error.message;
        }
        submit.disabled = false;
      },
    },
    el('h2', { id: 'dialog-title' }, title),
    ...body,
    problem,
    el('div', { class: 'actions dialog-actions' }, submit || null, button(submit ? 'Отмена' : 'Закрыть', cancel)));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      cancel();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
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
  function refOptions(field, ownId) {
    if (field.kind === 'stages') return STAGES.filter(({ id }) => id !== ownId).map(({ id, title }) => [id, title]);
    return source.state()[field.kind]
      .filter((record) => record.id !== ownId && (!field.types || field.types.includes(record.type)))
      .map((record) => [record.id, titleOf(field.kind, record).slice(0, 80)]);
  }

  async function showFile(file) {
    const url = await files.url(file.id).catch(() => null);
    if (!url) {
      openDialog(file.name, [el('p', {}, 'Файла нет на этом устройстве. Импортируйте с объединением полную копию с того устройства, где он добавлен.')]);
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
    // Печать ждёт загрузки всех миниатюр, см. ready().
    node.loading = files.url(file.id).then(async (url) => {
      if (!url) throw new Error('missing');
      image.src = url;
      await image.decode();
    }).catch(() => node.replaceChildren(el('span', {}, 'Фото нет на этом устройстве')));
    return node;
  }

  const ready = (container) => Promise.all([...container.querySelectorAll('.thumb')].map((node) => node.loading));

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
    const input = el('input', {
      ...props, type: 'file', multiple: true, accept: 'image/*,application/pdf',
      onchange: async () => {
        const chosen = [...input.files];
        input.value = '';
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
      },
    });
    show();
    return {
      focus: input,
      node: el('div', {}, input, status, box),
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
      const options = field.type === 'select' ? field.options : [['', '—'], ...refOptions(field, ownId)];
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
      date: { type: 'date', max: '9999-12-31' },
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
        // Недописанная дата даёт пустое value, поэтому отличаем её от очищенной.
        return input.validity.badInput ? 'invalid' : input.value;
      },
    };
  }

  // onSave получает уже проверенную запись. Скрытые поля сохраняют прежние значения.
  function recordDialog(fields, title, initial, onSave, { submitText = 'Сохранить', intro = '', askReason = false } = {}) {
    const shown = fields.filter((field) => field.form !== false);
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
    openDialog(title, body, submitText, () => {
      const { record, errors } = checkFields(fields, readAll());
      for (const name of Object.keys(inputs)) {
        messages[name].textContent = errors[name] || '';
        focusOf(name).setAttribute('aria-invalid', String(name in errors));
      }
      const [firstError] = Object.keys(errors);
      if (firstError) {
        rows[firstError].hidden = false;
        focusOf(firstError).focus();
        return false;
      }
      return onSave(record, reason ? reason.value.trim() : '');
    }, { isDirty: () => snapshot() !== before });
  }

  function download(content, name, type = 'application/json') {
    const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  root.Rem.ui = { source, el, button, select, openDialog, confirmDialog, recordDialog, fileButton, ready, download };
})(globalThis);
