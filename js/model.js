// Описание данных и их проверка. Без обращения к странице и хранилищу.
(function (root) {
  'use strict';

  const VERSION = 2;
  const MAX_MONEY = 1e11;
  const MAX_FILES = 30;
  const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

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

  const stageOptions = [...STAGES.map((s) => [s.id, s.title]), ['', 'Без этапа']];
  const TASK_STATUSES = [['todo', 'Не начата'], ['doing', 'В работе'], ['done', 'Готово']];
  const DEFECT_STATUSES = [['open', 'Открыт'], ['doing', 'В работе'], ['fixed', 'Устранён'], ['accepted', 'Принят']];
  const SEVERITIES = [['blocker', 'Блокирующий'], ['high', 'Высокая'], ['medium', 'Средняя'], ['low', 'Низкая']];
  const DECISION_STATUSES = [['proposed', 'На рассмотрении'], ['accepted', 'Принято'], ['cancelled', 'Отменено']];
  const CATEGORIES = [['materials', 'Материалы'], ['works', 'Работы'], ['delivery', 'Доставка'],
    ['machines', 'Аренда техники'], ['project', 'Проект и согласования'], ['other', 'Прочее']];
  const PAYMENT_KINDS = [['', 'Обычный платёж'], ['advance', 'Аванс'], ['interim', 'Промежуточный расчёт'], ['final', 'Финальный расчёт']];
  const MATERIAL_STATUSES = [['need', 'Нужно купить'], ['ordered', 'Заказано'], ['transit', 'В пути'],
    ['stock', 'На складе'], ['used', 'Использовано']];
  const CONTACT_TYPES = [['worker', 'Исполнитель / бригада'], ['supplier', 'Поставщик материалов'], ['quarry', 'Карьер (песок, щебень)'],
    ['sawmill', 'Лесопилка'], ['factory', 'Завод'], ['machines', 'Аренда техники'], ['office', 'Ведомство'], ['other', 'Другое']];
  const SELLERS = ['supplier', 'quarry', 'sawmill', 'factory', 'machines', 'other'];
  const LEVELS = [['1', 'Низкая'], ['2', 'Средняя'], ['3', 'Высокая']];
  const IMPACTS = [['1', 'Слабое'], ['2', 'Заметное'], ['3', 'Сильное']];
  const LISTS = [['day', 'Перед рабочим днём'], ['winter', 'Консервация на зиму'], ['own', 'Свой список']];
  const YES_NO = [['no', 'Не выполнено'], ['yes', 'Выполнено']];
  // Условные знаки плана. Размер по умолчанию в метрах, слой определяется типом.
  const MARKS = [
    { id: 'door', title: 'Дверь', layer: 'openings', w: 0.9, h: 0.2 },
    { id: 'window', title: 'Окно', layer: 'openings', w: 1.5, h: 0.2 },
    { id: 'stairs', title: 'Лестница', layer: 'openings', w: 1, h: 3 },
    { id: 'socket', title: 'Розетка', layer: 'electric', w: 0.3, h: 0.3, sign: 'Р' },
    { id: 'switch', title: 'Выключатель', layer: 'electric', w: 0.3, h: 0.3, sign: 'В' },
    { id: 'light', title: 'Светильник', layer: 'electric', w: 0.4, h: 0.4, sign: 'С' },
    { id: 'water', title: 'Вывод воды', layer: 'plumbing', w: 0.3, h: 0.3, sign: 'ХГ' },
    { id: 'drain', title: 'Канализация', layer: 'plumbing', w: 0.3, h: 0.3, sign: 'К' },
    { id: 'radiator', title: 'Радиатор', layer: 'heating', w: 1, h: 0.2 },
    { id: 'furniture', title: 'Мебель', layer: 'furniture', w: 2, h: 0.9 },
    { id: 'defect', title: 'Место дефекта', layer: 'defects', w: 0.4, h: 0.4, sign: '!' },
  ];
  const LAYERS = [['openings', 'Проёмы и лестницы'], ['electric', 'Электрика'], ['plumbing', 'Сантехника'],
    ['heating', 'Отопление'], ['furniture', 'Мебель'], ['defects', 'Дефекты']];

  const text = (name, label, more) => ({ name, label, type: 'text', ...more });
  const area = (name, label, more) => ({ name, label, type: 'textarea', ...more });
  const date = (name, label, more) => ({ name, label, type: 'date', ...more });
  const number = (name, label, more) => ({ name, label, type: 'number', ...more });
  const money = (name, label, more) => ({ name, label, type: 'money', ...more });
  const choice = (name, label, options, more) => ({ name, label, type: 'select', options, ...more });
  const ref = (name, label, kind, more) => ({ name, label, type: 'ref', kind, ...more });
  const refs = (name, label, kind) => ({ name, label, type: 'refs', kind });
  const files = (label = 'Фото и PDF') => ({ name: 'files', label, type: 'files' });
  const stage = (def = STAGES[0].id) => choice('stageId', 'Этап', stageOptions, { def });
  const currency = () => choice('currency', 'Валюта', CURRENCIES.map((c) => [c, c]));
  const note = () => area('note', 'Заметка');

  // Одно описание полей служит и для форм, и для проверки импорта.
  // Поле без значения в файле получает значение по умолчанию; обязательное — ошибку.
  const FIELDS = {
    settings: [
      text('title', 'Название проекта'),
      { name: 'rateUsd', label: 'Курс: сколько BYN за 1 USD', type: 'rate' },
      { name: 'rateEur', label: 'Курс: сколько BYN за 1 EUR', type: 'rate' },
      date('rateDate', 'Дата курса'),
    ],
    stages: [
      date('start', 'Начало по плану'),
      date('end', 'Окончание по плану'),
      refs('after', 'Начинается после этапов', 'stages'),
      { name: 'percent', label: 'Процент вручную (пусто — считать по задачам)', type: 'percent' },
      choice('need', 'Нужен ли этап', [['yes', 'Нужен'], ['no', 'Не нужен']]),
      note(),
      date('closed', 'Закрыт', { form: false }),
    ],
    criteria: [area('title', 'Что должно быть выполнено или проверено', { required: true }), stage(), choice('status', 'Состояние', YES_NO)],
    tasks: [
      text('title', 'Задача', { required: true }),
      stage(),
      text('assignee', 'Исполнитель', { list: 'contacts' }),
      date('start', 'Начало'),
      date('due', 'Срок'),
      choice('status', 'Статус', TASK_STATUSES),
      refs('after', 'Начинается после задач', 'tasks'),
      ref('roomId', 'Помещение', 'rooms'),
      note(),
      files(),
      date('doneOn', 'Выполнена', { form: false }),
    ],
    checks: [
      text('title', 'Что проверяем', { required: true }),
      stage(),
      date('date', 'Дата проверки (пусто — не проверено)'),
      text('by', 'Кто проверил', { list: 'contacts' }),
      note(),
      files(),
    ],
    lists: [text('title', 'Пункт', { required: true }), choice('list', 'Список', LISTS), choice('status', 'Состояние', YES_NO)],
    budget: [
      text('title', 'Статья', { required: true }),
      stage(),
      choice('category', 'Категория', CATEGORIES),
      money('plan', 'План'),
      money('actual', 'Потрачено помимо журнала расходов'),
      currency(),
    ],
    expenses: [
      text('title', 'За что', { required: true }),
      date('date', 'Дата', { required: true }),
      money('amount', 'Сумма', { required: true }),
      currency(),
      choice('category', 'Категория', CATEGORIES),
      stage(''),
      ref('budgetId', 'Статья бюджета', 'budget'),
      ref('contactId', 'Кому', 'contacts'),
      ref('orderId', 'Наряд', 'orders'),
      choice('payment', 'Вид платежа', PAYMENT_KINDS),
      note(),
      files('Чек, накладная'),
    ],
    payments: [
      text('title', 'За что', { required: true }),
      date('due', 'К какой дате'),
      money('amount', 'Сумма', { required: true }),
      currency(),
      choice('category', 'Категория', CATEGORIES),
      stage(''),
      ref('budgetId', 'Статья бюджета', 'budget'),
      ref('contactId', 'Кому', 'contacts'),
      ref('orderId', 'Наряд', 'orders'),
      choice('payment', 'Вид платежа', PAYMENT_KINDS),
      choice('status', 'Состояние', [['planned', 'Запланирован'], ['paid', 'Оплачен']]),
    ],
    materials: [
      text('title', 'Материал', { required: true }),
      stage(),
      text('unit', 'Единица', { def: 'шт.' }),
      number('qty', 'Нужно по расчёту'),
      number('bought', 'Куплено'),
      number('used', 'Израсходовано'),
      money('price', 'Цена за единицу'),
      currency(),
      date('due', 'Нужно к дате'),
      choice('status', 'Статус', MATERIAL_STATUSES),
      ref('contactId', 'Поставщик', 'contacts', { types: SELLERS }),
      { name: 'link', label: 'Ссылка на товар', type: 'url' },
      note(),
      files(),
    ],
    contacts: [
      text('title', 'Имя или название', { required: true }),
      choice('type', 'Тип', CONTACT_TYPES),
      text('specialty', 'Специальность или товар'),
      text('phone', 'Телефон', { input: 'tel' }),
      text('address', 'Адрес'),
      number('distance', 'Расстояние до участка, км', { only: SELLERS }),
      text('delivery', 'Срок и условия доставки', { only: SELLERS }),
      choice('rating', 'Моя оценка', [['', 'Без оценки'], ['5', '5 — отлично'], ['4', '4 — хорошо'], ['3', '3 — средне'], ['2', '2 — плохо'], ['1', '1 — больше не звать']]),
      choice('status', 'Статус', [['candidate', 'Кандидат'], ['active', 'Работаем'], ['done', 'Закончили'], ['rejected', 'Отказались']]),
      { name: 'link', label: 'Сайт', type: 'url' },
      note(),
    ],
    orders: [
      text('title', 'Работа', { required: true }),
      ref('contactId', 'Исполнитель', 'contacts', { types: ['worker', 'machines', 'other'] }),
      stage(),
      area('scope', 'Что сделать и как принимаем'),
      number('qty', 'Объём'),
      text('unit', 'Единица', { def: 'м²' }),
      money('rate', 'Расценка за единицу'),
      currency(),
      date('due', 'Срок'),
      choice('status', 'Статус', [['draft', 'Черновик'], ['issued', 'Выдан'], ['doing', 'В работе'], ['accepted', 'Принят']]),
      date('accepted', 'Дата приёмки'),
      area('remarks', 'Замечания при приёмке'),
      files(),
    ],
    documents: [
      text('title', 'Документ', { required: true }),
      choice('category', 'Категория', [['permit', 'Разрешения'], ['utility', 'Технические условия'], ['project', 'Проект'],
        ['contract', 'Договоры'], ['receipt', 'Чеки и гарантии'], ['other', 'Прочее']]),
      choice('status', 'Статус', [['none', 'Не начат'], ['doing', 'Готовим'], ['sent', 'Подан'], ['ready', 'Получен']]),
      text('number', 'Номер'),
      date('due', 'Получить до'),
      date('issued', 'Дата документа'),
      date('until', 'Действует до'),
      ref('contactId', 'Куда обращаться', 'contacts'),
      { name: 'link', label: 'Ссылка', type: 'url' },
      note(),
      files('Файлы документа'),
    ],
    defects: [
      area('title', 'Описание', { required: true }),
      stage(''),
      ref('roomId', 'Помещение', 'rooms'),
      text('location', 'Где'),
      text('assignee', 'Ответственный', { list: 'contacts' }),
      date('date', 'Дата обнаружения'),
      date('due', 'Устранить до'),
      choice('severity', 'Критичность', SEVERITIES),
      choice('status', 'Статус', DEFECT_STATUSES),
      files('Фото'),
    ],
    risks: [
      area('title', 'Риск', { required: true }),
      stage(''),
      choice('probability', 'Вероятность', LEVELS, { def: '2' }),
      choice('impact', 'Влияние', IMPACTS, { def: '2' }),
      area('mitigation', 'Что делаем, чтобы не случилось'),
      text('assignee', 'Кто следит'),
      choice('status', 'Статус', [['open', 'Следим'], ['closed', 'Закрыт'], ['happened', 'Случился']]),
    ],
    decisions: [
      area('title', 'Что решили', { required: true }),
      date('date', 'Когда'),
      area('reason', 'Почему'),
      area('alternatives', 'Отклонённые альтернативы'),
      choice('status', 'Статус', DECISION_STATUSES),
    ],
    diary: [
      date('date', 'Дата', { required: true }),
      area('title', 'Что происходило', { required: true }),
      stage(''),
      text('weather', 'Погода'),
      files('Фото'),
    ],
    rooms: [
      text('title', 'Помещение', { required: true }),
      text('floor', 'Этаж', { def: '1' }),
      number('w', 'Длина, м (по горизонтали)'),
      number('h', 'Ширина, м (по вертикали)'),
      number('height', 'Высота потолка, м', { def: 2.7 }),
      number('openings', 'Площадь окон и дверей, м²'),
      area('finish', 'Отделка: пол, стены, потолок'),
      number('x', 'Отступ на плане слева, м'),
      number('y', 'Отступ на плане сверху, м'),
    ],
    marks: [
      choice('type', 'Элемент', MARKS.map(({ id, title }) => [id, title])),
      text('title', 'Подпись'),
      text('floor', 'Этаж', { def: '1' }),
      number('w', 'Размер по горизонтали, м', { def: 0.9 }),
      number('h', 'Размер по вертикали, м', { def: 0.2 }),
      number('x', 'Отступ слева, м'),
      number('y', 'Отступ сверху, м'),
      ref('defectId', 'Дефект', 'defects', { only: ['defect'] }),
    ],
    log: [
      text('by', 'Кто'), text('kind', 'Раздел'), text('record', 'Запись'),
      choice('action', 'Действие', [['add', 'добавлено'], ['edit', 'изменено'], ['delete', 'удалено'], ['import', 'импорт']]),
      area('title', 'Название'), area('text', 'Изменения'), area('reason', 'Причина'),
    ],
  };

  const KIND_TITLES = {
    settings: 'Настройки', stages: 'Этапы', criteria: 'Критерии приёмки', tasks: 'Задачи', checks: 'Скрытые работы',
    lists: 'Чек-листы', budget: 'Бюджет', expenses: 'Расходы', payments: 'План платежей', materials: 'Материалы',
    contacts: 'Контакты', orders: 'Наряды', documents: 'Документы', defects: 'Дефекты', risks: 'Риски',
    decisions: 'Решения', diary: 'Дневник', rooms: 'Помещения', marks: 'Элементы плана', log: 'История',
  };
  const KINDS = Object.keys(FIELDS);
  // Разделы первой версии формата: в её файлах есть только они.
  const V1_KINDS = ['tasks', 'checks', 'budget', 'defects', 'decisions'];
  // Записи с постоянными id есть всегда. updated: 0 — запись ещё не трогали.
  const FIXED = {
    settings: [{ id: 'project' }],
    stages: STAGES.map(({ id }, index) => ({ id, after: index ? [STAGES[index - 1].id] : [] })),
    checks: HIDDEN_WORKS,
  };

  const maxLength = (field) => (field.type === 'textarea' ? 2000 : 200);
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function defaultOf(field) {
    if (field.def !== undefined) return field.def;
    if (field.type === 'select') return field.options[0][0];
    if (field.type === 'percent') return null;
    if (field.type === 'refs' || field.type === 'files') return [];
    return ['money', 'number', 'rate'].includes(field.type) ? 0 : '';
  }

  // Запись с заполненными по умолчанию полями.
  const blank = (kind, values = {}) =>
    Object.fromEntries(FIELDS[kind].map((field) => [field.name, values[field.name] ?? defaultOf(field)]));
  const fixedRecord = (kind, item) => ({ id: item.id, updated: 0, ...blank(kind, item) });

  function emptyState() {
    const state = { version: VERSION, deleted: [] };
    for (const kind of KINDS) state[kind] = (FIXED[kind] || []).map((item) => fixedRecord(kind, item));
    return state;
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

  // То же для количеств и размеров: до трёх знаков, для курса — до четырёх.
  function parseNumber(text) {
    const compact = text.replace(/\s/g, '').replace(',', '.');
    if (compact === '') return 0;
    return /^\d+(\.\d+)?$/.test(compact) ? Number(compact) : NaN;
  }

  const isId = (value) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);
  const isDecimal = (value, digits) => Number.isFinite(value) && value >= 0 && value <= MAX_MONEY
    && Number(value.toFixed(digits)) === value;

  function isUrl(value) {
    try {
      return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }

  const isFile = (value) => isObject(value) && isId(value.id) && typeof value.name === 'string'
    && value.name.length <= 200 && FILE_TYPES.includes(value.type);

  function fieldError(field, value) {
    switch (field.type) {
      case 'money':
        if (!isDecimal(value, 2)) return 'Нужна сумма от 0, не больше двух знаков после запятой';
        return field.required && value === 0 ? 'Укажите сумму' : '';
      case 'number': return isDecimal(value, 3) ? '' : 'Нужно число от 0, не больше трёх знаков после запятой';
      case 'rate': return isDecimal(value, 4) ? '' : 'Нужен курс от 0, не больше четырёх знаков после запятой';
      case 'percent':
        return value === null || (Number.isInteger(value) && value >= 0 && value <= 100) ? '' : 'Нужно целое число от 0 до 100';
      case 'ref': return value === '' || isId(value) ? '' : 'Неверная ссылка';
      case 'refs': return Array.isArray(value) && value.length <= 200 && value.every(isId) ? '' : 'Неверные ссылки';
      case 'files':
        return Array.isArray(value) && value.length <= MAX_FILES && value.every(isFile) ? '' : `Неверный список файлов (не больше ${MAX_FILES})`;
      default:
    }
    if (typeof value !== 'string') return 'Нужен текст';
    if (field.type === 'select') {
      return field.options.some(([key]) => key === value) ? '' : 'Недопустимое значение';
    }
    if (field.required && value.trim() === '') return 'Заполните поле';
    if (field.type === 'date') return value === '' || isDate(value) ? '' : 'Неверная дата';
    if (field.type === 'url' && value.trim() !== '' && !isUrl(value.trim())) return 'Нужен адрес, который начинается с https://';
    return value.length > maxLength(field) ? `Не больше ${maxLength(field)} символов` : '';
  }

  function cleanValue(field, value) {
    if (typeof value === 'string') return value.trim();
    if (field.type === 'refs') return [...new Set(value)];
    if (field.type === 'files') return value.map(({ id, name, type }) => ({ id, name, type }));
    return value;
  }

  // Возвращает только известные поля и ошибки по именам полей.
  function checkFields(fields, raw) {
    const record = {};
    const errors = {};
    for (const field of fields) {
      const value = raw[field.name] === undefined && !field.required ? defaultOf(field) : raw[field.name];
      const error = fieldError(field, value);
      if (error) errors[field.name] = error;
      else record[field.name] = cleanValue(field, value);
    }
    return { record, errors };
  }

  const isTime = (value) => Number.isInteger(value) && value >= 0 && value <= 8.64e15;

  function checkDeleted(list) {
    if (!Array.isArray(list)) throw new Error('Удалённые записи: нужен список');
    return list.map((raw) => {
      if (!isObject(raw) || !KINDS.includes(raw.kind) || !isId(raw.id) || !isTime(raw.updated)) {
        throw new Error('Удалённые записи: неверный формат');
      }
      return { kind: raw.kind, id: raw.id, updated: raw.updated };
    });
  }

  // Формат 1 → 2: у записей появляется время изменения, у проекта — новые разделы.
  // Время 1 у всех перенесённых записей: старше любой новой правки, но новее нетронутых.
  function migrate(data) {
    const next = emptyState();
    for (const kind of V1_KINDS) {
      next[kind] = Array.isArray(data[kind])
        ? data[kind].map((raw) => (isObject(raw) ? { ...raw, updated: 1 } : raw)) : data[kind];
    }
    if (Array.isArray(next.checks)) {
      next.checks = next.checks.map((raw) => {
        const known = isObject(raw) && HIDDEN_WORKS.find(({ id }) => id === raw.id);
        if (!known) return raw;
        return { ...raw, title: known.title, stageId: known.stageId, updated: raw.date || raw.note ? 1 : 0 };
      });
    }
    return next;
  }

  const checkRecord = (kind, raw) => checkFields(FIELDS[kind], raw);

  function checkList(kind, list) {
    if (!Array.isArray(list)) throw new Error(`«${KIND_TITLES[kind]}»: нужен список`);
    const ids = new Set();
    return list.map((raw, index) => {
      const place = `«${KIND_TITLES[kind]}», запись ${index + 1}`;
      if (!isObject(raw)) throw new Error(`${place}: неверный формат`);
      if (!isId(raw.id)) throw new Error(`${place}: неверный id`);
      if (ids.has(raw.id)) throw new Error(`${place}: повторяется id`);
      ids.add(raw.id);
      const { record, errors } = checkRecord(kind, raw);
      const [name] = Object.keys(errors);
      if (name) {
        const { label } = FIELDS[kind].find((field) => field.name === name);
        throw new Error(`${place}, поле «${label}»: ${errors[name]}`);
      }
      if (!isTime(raw.updated)) throw new Error(`${place}: неверное время изменения`);
      return { id: raw.id, updated: raw.updated, ...record };
    });
  }

  // Изменения для обмена с сервером: { kind, record } или { kind, id, updated, deleted: true }.
  // Возвращает неполный набор данных: только пришедшие записи, готовые для объединения.
  function parseChanges(list) {
    if (!Array.isArray(list) || !list.every((item) => isObject(item) && KINDS.includes(item.kind))) throw new Error('Изменения: неверный формат');
    const state = { version: VERSION, deleted: checkDeleted(list.filter((item) => item.deleted)) };
    for (const kind of KINDS) {
      state[kind] = checkList(kind, list.filter((item) => item.kind === kind && !item.deleted).map((item) => item.record));
    }
    if (['stages', 'settings'].some((kind) => state[kind].some(({ id }) => !isFixed(kind, id)))) throw new Error('Изменения: неизвестная запись');
    return state;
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
    if (data.version === 1) data = migrate(data);
    if (data.version !== VERSION) throw new Error('Неподдерживаемая версия данных');

    const state = { version: VERSION, deleted: checkDeleted(data.deleted) };
    // У пункта без названия, которого нет среди типовых, непонятно, что проверять.
    if (Array.isArray(data.checks) && data.checks.some((raw) => isObject(raw) && raw.title === undefined
      && !HIDDEN_WORKS.some(({ id }) => id === raw.id))) {
      throw new Error('«Скрытые работы»: неизвестный пункт');
    }
    for (const kind of KINDS) state[kind] = withFixed(kind, checkList(kind, data[kind]));
    for (const kind of ['stages', 'settings']) {
      if (state[kind].length !== FIXED[kind].length) throw new Error(`«${KIND_TITLES[kind]}»: неизвестная запись`);
    }
    return state;
  }

  // Постоянные записи всегда на месте и идут первыми.
  function withFixed(kind, list) {
    const fixed = FIXED[kind];
    if (!fixed) return list;
    return [
      ...fixed.map((item) => list.find(({ id }) => id === item.id) || fixedRecord(kind, item)),
      ...list.filter(({ id }) => !fixed.some((item) => item.id === id)),
    ];
  }

  const isFixed = (kind, id) => (FIXED[kind] || []).some((item) => item.id === id);
  const stageTitle = (id) => STAGES.find((item) => item.id === id)?.title || 'Без этапа';
  const optionsOf = (kind, name) => FIELDS[kind].find((field) => field.name === name).options;
  const optionTitle = (kind, name, value) => optionsOf(kind, name).find(([key]) => key === value)[1];
  // Название записи для списков, ссылок и истории.
  function titleOf(kind, record) {
    if (kind === 'stages') return stageTitle(record.id);
    if (kind === 'settings') return 'Настройки проекта';
    if (kind === 'marks') return [optionTitle('marks', 'type', record.type), record.title].filter(Boolean).join(': ');
    return record.title;
  }

  root.Rem = root.Rem || {};
  root.Rem.model = {
    VERSION, STAGES, HIDDEN_WORKS, CURRENCIES, FIELDS, KINDS, KIND_TITLES, FILE_TYPES, MAX_FILES, MARKS, LAYERS, LISTS, CATEGORIES,
    maxLength, blank, emptyState, isId, isFixed, withFixed, parseMoney, parseNumber, checkFields, checkRecord, parseState, parseChanges,
    stageTitle, optionsOf, optionTitle, titleOf,
  };
})(globalThis);
