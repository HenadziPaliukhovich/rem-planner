// Описание данных и их проверка. Без обращения к странице и хранилищу.
(function (root) {
  'use strict';

  const VERSION = 1;
  const MAX_MONEY = 1e11;

  const STAGES = [
    { id: 'zero', title: 'Нулевой цикл', hint: 'Геодезия, разбивка, земляные работы' },
    { id: 'foundation', title: 'Фундамент' },
    { id: 'basement', title: 'Цокольный этаж / подвал' },
    { id: 'frame', title: 'Коробка', hint: 'Стены, перекрытия' },
    { id: 'roof', title: 'Кровля' },
    { id: 'engineering', title: 'Инженерные системы', hint: 'Электрика, водоснабжение, канализация, отопление' },
    { id: 'facade', title: 'Фасад и утепление' },
    { id: 'rough', title: 'Черновая отделка' },
    { id: 'finish', title: 'Чистовая отделка' },
    { id: 'landscaping', title: 'Благоустройство участка' },
  ];

  const HIDDEN_WORKS = [
    { id: 'rebar', stageId: 'foundation', title: 'Арматура фундамента (до заливки)' },
    { id: 'waterproofing', stageId: 'rough', title: 'Гидроизоляция под стяжкой' },
    { id: 'floor-pipes', stageId: 'engineering', title: 'Трубы тёплого пола / канализации в стяжке' },
    { id: 'wiring', stageId: 'engineering', title: 'Проводка в стенах до штукатурки' },
    { id: 'insulation', stageId: 'frame', title: 'Утеплитель в перекрытиях' },
  ];

  const CURRENCIES = ['BYN', 'USD', 'EUR'];

  const stageOptions = STAGES.map((s) => [s.id, s.title]);
  const TASK_STATUSES = [['todo', 'Не начата'], ['doing', 'В работе'], ['done', 'Готово']];
  const DEFECT_STATUSES = [['open', 'Открыт'], ['doing', 'В работе'], ['fixed', 'Устранён'], ['accepted', 'Принят']];
  const SEVERITIES = [['blocker', 'Блокирующий'], ['high', 'Высокая'], ['medium', 'Средняя'], ['low', 'Низкая']];
  const DECISION_STATUSES = [['proposed', 'На рассмотрении'], ['accepted', 'Принято'], ['cancelled', 'Отменено']];

  // Одно описание полей служит и для форм, и для проверки импорта.
  const FIELDS = {
    tasks: [
      { name: 'title', label: 'Задача', type: 'text', required: true },
      { name: 'stageId', label: 'Этап', type: 'select', options: stageOptions },
      { name: 'assignee', label: 'Исполнитель', type: 'text' },
      { name: 'due', label: 'Срок', type: 'date' },
      { name: 'status', label: 'Статус', type: 'select', options: TASK_STATUSES },
    ],
    checks: [
      { name: 'date', label: 'Дата проверки (пусто — не проверено)', type: 'date' },
      { name: 'note', label: 'Заметка', type: 'textarea' },
    ],
    budget: [
      { name: 'title', label: 'Статья', type: 'text', required: true },
      { name: 'stageId', label: 'Этап', type: 'select', options: stageOptions },
      { name: 'plan', label: 'План', type: 'money' },
      { name: 'actual', label: 'Факт', type: 'money' },
      { name: 'currency', label: 'Валюта', type: 'select', options: CURRENCIES.map((c) => [c, c]) },
    ],
    defects: [
      { name: 'title', label: 'Описание', type: 'textarea', required: true },
      { name: 'location', label: 'Где', type: 'text' },
      { name: 'assignee', label: 'Ответственный', type: 'text' },
      { name: 'date', label: 'Дата обнаружения', type: 'date' },
      { name: 'severity', label: 'Критичность', type: 'select', options: SEVERITIES },
      { name: 'status', label: 'Статус', type: 'select', options: DEFECT_STATUSES },
    ],
    decisions: [
      { name: 'title', label: 'Что решили', type: 'textarea', required: true },
      { name: 'date', label: 'Когда', type: 'date' },
      { name: 'reason', label: 'Почему', type: 'textarea' },
      { name: 'alternatives', label: 'Отклонённые альтернативы', type: 'textarea' },
      { name: 'status', label: 'Статус', type: 'select', options: DECISION_STATUSES },
    ],
  };

  const KIND_TITLES = {
    tasks: 'Задачи', checks: 'Скрытые работы', budget: 'Бюджет', defects: 'Дефекты', decisions: 'Решения',
  };

  const maxLength = (field) => (field.type === 'textarea' ? 2000 : 200);
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function emptyState() {
    return {
      version: VERSION,
      tasks: [],
      checks: HIDDEN_WORKS.map(({ id }) => ({ id, date: '', note: '' })),
      budget: [],
      defects: [],
      decisions: [],
    };
  }

  function isDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  // «1 234,56» → 1234.56; пустая строка → 0; всё непонятное → NaN.
  function parseMoney(text) {
    const compact = text.replace(/\s/g, '').replace(',', '.');
    if (compact === '') return 0;
    return /^\d+(\.\d{1,2})?$/.test(compact) ? Number(compact) : NaN;
  }

  function fieldError(field, value) {
    if (field.type === 'money') {
      const valid = Number.isFinite(value) && value >= 0 && value <= MAX_MONEY
        && Number(value.toFixed(2)) === value;
      return valid ? '' : 'Нужна сумма от 0, не больше двух знаков после запятой';
    }
    if (typeof value !== 'string') return 'Нужен текст';
    if (field.type === 'select') {
      return field.options.some(([key]) => key === value) ? '' : 'Недопустимое значение';
    }
    if (field.type === 'date') return value === '' || isDate(value) ? '' : 'Неверная дата';
    if (field.required && value.trim() === '') return 'Заполните поле';
    return value.length > maxLength(field) ? `Не больше ${maxLength(field)} символов` : '';
  }

  // Возвращает только известные поля и ошибки по именам полей.
  function checkRecord(kind, raw) {
    const record = {};
    const errors = {};
    for (const field of FIELDS[kind]) {
      const value = raw[field.name];
      const error = fieldError(field, value);
      if (error) errors[field.name] = error;
      else record[field.name] = typeof value === 'string' ? value.trim() : value;
    }
    return { record, errors };
  }

  function checkList(kind, list) {
    if (!Array.isArray(list)) throw new Error(`«${KIND_TITLES[kind]}»: нужен список`);
    const ids = new Set();
    return list.map((raw, index) => {
      const place = `«${KIND_TITLES[kind]}», запись ${index + 1}`;
      if (!isObject(raw)) throw new Error(`${place}: неверный формат`);
      if (typeof raw.id !== 'string' || !/^[\w-]{1,64}$/.test(raw.id)) throw new Error(`${place}: неверный id`);
      if (ids.has(raw.id)) throw new Error(`${place}: повторяется id`);
      ids.add(raw.id);
      const { record, errors } = checkRecord(kind, raw);
      const [name] = Object.keys(errors);
      if (name) {
        const { label } = FIELDS[kind].find((field) => field.name === name);
        throw new Error(`${place}, поле «${label}»: ${errors[name]}`);
      }
      return { id: raw.id, ...record };
    });
  }

  // Проверяет весь набор данных и возвращает чистую копию либо бросает ошибку.
  function parseState(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Это не JSON');
    }
    if (!isObject(data)) throw new Error('Это не данные планировщика');
    if (data.version !== VERSION) throw new Error('Неподдерживаемая версия данных');

    const state = { version: VERSION };
    for (const kind of Object.keys(FIELDS)) state[kind] = checkList(kind, data[kind]);

    const known = emptyState().checks;
    if (state.checks.some(({ id }) => !known.some((item) => item.id === id))) {
      throw new Error('«Скрытые работы»: неизвестный пункт');
    }
    state.checks = known.map((item) => state.checks.find(({ id }) => id === item.id) || item);
    return state;
  }

  root.Rem = root.Rem || {};
  root.Rem.model = {
    STAGES, HIDDEN_WORKS, CURRENCIES, FIELDS, KIND_TITLES,
    maxLength, emptyState, parseMoney, checkRecord, parseState,
  };
})(globalThis);
