// Построение элементов и диалоги. Текст попадает на страницу только как textContent.
(function (root) {
  'use strict';

  const { FIELDS, maxLength, parseMoney, checkRecord } = root.Rem.model;

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
      else if (value !== false && value !== undefined) node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.filter((child) => child !== null));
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
  function openDialog(title, body, submitText, onSubmit, danger = false) {
    const openerId = document.activeElement?.id;
    const dialog = el('dialog', { 'aria-labelledby': 'dialog-title' });
    const problem = el('p', { class: 'error', role: 'alert' });
    const form = el('form', {
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        problem.textContent = '';
        try {
          if (onSubmit() !== false) dialog.close();
        } catch (error) {
          problem.textContent = error.message;
        }
      },
    },
    el('h2', { id: 'dialog-title' }, title),
    ...body,
    problem,
    el('div', { class: 'actions' },
      el('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, submitText),
      button('Отмена', () => dialog.close())));
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (openerId) document.getElementById(openerId)?.focus();
    });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }

  const confirmDialog = (title, text, submitText, onConfirm) =>
    openDialog(title, [el('p', {}, text)], submitText, onConfirm, true);

  function createInput(field, value) {
    const props = { id: `field-${field.name}`, 'aria-describedby': `error-${field.name}` };
    if (field.type === 'select') return select(field.options, value, props);
    if (field.type === 'textarea') {
      const area = el('textarea', { ...props, rows: 3, maxlength: maxLength(field) });
      area.value = value;
      return area;
    }
    const byType = {
      text: { type: 'text', maxlength: maxLength(field) },
      date: { type: 'date', max: '9999-12-31' },
      money: { type: 'text', inputmode: 'decimal', placeholder: '0,00' },
    };
    const input = el('input', { ...props, ...byType[field.type] });
    input.value = field.type === 'money' ? String(value || '').replace('.', ',') : value;
    return input;
  }

  function readInput(field, input) {
    if (field.type === 'money') return parseMoney(input.value);
    // Недописанная дата даёт пустое value, поэтому отличаем её от очищенной.
    return input.validity.badInput ? 'invalid' : input.value;
  }

  // onSave получает уже проверенную запись.
  function recordDialog(kind, title, initial, onSave) {
    const inputs = {};
    const messages = {};
    const body = FIELDS[kind].map((field) => {
      inputs[field.name] = createInput(field, initial[field.name]);
      messages[field.name] = el('span', { class: 'error', id: `error-${field.name}` });
      return el('div', { class: 'field' },
        el('label', { for: `field-${field.name}` }, field.label + (field.required ? ' *' : '')),
        inputs[field.name],
        messages[field.name]);
    });
    openDialog(title, body, 'Сохранить', () => {
      const raw = Object.fromEntries(FIELDS[kind].map((f) => [f.name, readInput(f, inputs[f.name])]));
      const { record, errors } = checkRecord(kind, raw);
      for (const name of Object.keys(inputs)) {
        messages[name].textContent = errors[name] || '';
        inputs[name].setAttribute('aria-invalid', String(name in errors));
      }
      const [firstError] = Object.keys(errors);
      if (firstError) {
        inputs[firstError].focus();
        return false;
      }
      return onSave(record);
    });
  }

  function download(text, name) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  root.Rem.ui = { el, button, select, confirmDialog, recordDialog, download };
})(globalThis);
