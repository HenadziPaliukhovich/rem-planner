// Проект реального размера для проверок скорости и снимков экрана. Все имена и суммы придуманы.
'use strict';
for (const name of ['model', 'seeds']) require(`../js/${name}.js`);

const { emptyState, blank, STAGES } = globalThis.Rem.model;
const { seeds } = globalThis.Rem;

const DAY = 86400000;
const iso = (time) => new Date(time).toISOString().slice(0, 10);

const TASKS = {
  zero: ['Вынести оси дома', 'Снять плодородный слой', 'Выкопать траншеи', 'Подвести временное электричество', 'Завезти бытовку'],
  foundation: ['Собрать опалубку', 'Связать арматуру', 'Залить бетон', 'Снять опалубку', 'Сделать гидроизоляцию', 'Проложить гильзы под коммуникации'],
  basement: ['Утеплить цоколь', 'Обратная засыпка', 'Ввод воды и канализации'],
  frame: ['Кладка первого ряда', 'Кладка стен первого этажа', 'Армопояс', 'Перекрытие', 'Кладка второго этажа', 'Перемычки', 'Вентканалы'],
  roof: ['Мауэрлат', 'Стропила', 'Плёнка и контробрешётка', 'Обрешётка', 'Металлочерепица', 'Водостоки', 'Подшивка свесов'],
  engineering: ['Разводка электрики', 'Щит', 'Трубы отопления', 'Коллектор тёплого пола', 'Разводка воды', 'Канализация', 'Вентиляция'],
  facade: ['Утеплитель на стены', 'Армирующий слой', 'Штукатурка фасада', 'Отливы'],
  rough: ['Штукатурка стен', 'Стяжка', 'Гипсокартон', 'Гидроизоляция санузлов'],
  finish: ['Плитка в ванной', 'Ламинат', 'Покраска', 'Двери', 'Сантехника', 'Розетки и светильники'],
  landscaping: ['Отмостка', 'Дорожки', 'Забор', 'Газон'],
};
const GOODS = [['Бетон М300', 'materials', 1840], ['Арматура 12 мм', 'materials', 960.5], ['Газобетон D500', 'materials', 4210], ['Доставка песка', 'delivery', 280],
  ['Работа каменщиков', 'works', 1500], ['Кран', 'machines', 420], ['Клей для блоков', 'materials', 187.4], ['Пиломатериалы', 'materials', 1320],
  ['Саморезы и крепёж', 'materials', 46.8], ['Кабель ВВГ', 'materials', 312], ['Проектные работы', 'project', 900], ['Топливо', 'other', 85.2]];

function volume({ now = Date.now(), tasks = 300, expenses = 1500, photos = 500 } = {}) {
  const state = emptyState();
  const start = now - 300 * DAY;
  const fresh = (kind, id, record, at = now) => ({ id, updated: Math.round(at), ...blank(kind, record) });
  let photo = 0;
  const take = (count, label) => Array.from({ length: Math.max(0, Math.min(count, photos - photo)) }, () =>
    ({ id: `photo-${photo += 1}`, name: `${label}-${photo}.jpg`, type: 'image/jpeg' }));

  state.settings = [fresh('settings', 'project', { title: 'Дом у леса', rateUsd: 3.05, rateEur: 3.4, rateDate: iso(now - 9 * DAY) })];
  const length = 60;
  state.stages = STAGES.map(({ id }, index) => fresh('stages', id, {
    start: iso(start + index * length * DAY), end: iso(start + ((index + 1) * length - 1) * DAY), after: index ? [STAGES[index - 1].id] : [],
    closed: index < 4 ? iso(start + ((index + 1) * length + 2) * DAY) : '',
  }));
  const people = [['Бригада каменщиков', 'worker', 'Кладка, армопояс'], ['Электрик', 'worker', 'Электромонтаж'], ['Кровельщики', 'worker', 'Кровля под ключ'],
    ['База стройматериалов', 'supplier', 'Газобетон, клей'], ['Карьер', 'quarry', 'Песок, щебень'], ['Лесопилка', 'sawmill', 'Стропила, доска'], ['Аренда крана', 'machines', 'Кран 25 т']];
  state.contacts = people.map(([title, type, specialty], index) => fresh('contacts', `c${index}`,
    { title, type, specialty, phone: '+375 29 000-00-0' + index, distance: index > 2 ? 6 + index * 4 : 0, rating: String(5 - (index % 3)), status: 'active' }));
  state.rooms = [['Кухня-гостиная', 6.2, 5.4], ['Спальня', 4, 3.6], ['Детская', 3.8, 3.6], ['Санузел', 2.4, 2.2], ['Прихожая', 3, 2.1], ['Котельная', 2.4, 2.6]]
    .map(([title, w, h], index) => fresh('rooms', `r${index}`, { title, w, h, x: index < 3 ? [0, 6.3, 10.4][index] : [6.3, 8.8, 0][index - 3], y: index < 3 ? 0 : index === 5 ? 5.5 : 3.7, openings: 2.2 }));

  state.tasks = Array.from({ length: tasks }, (_, index) => {
    const stage = STAGES[Math.floor((index * STAGES.length) / tasks)].id;
    const at = Math.floor((index * STAGES.length * length) / tasks);
    const due = start + (at + 4) * DAY;
    const names = TASKS[stage];
    const status = due < now - 6 * DAY ? 'done' : due < now + 5 * DAY ? 'doing' : 'todo';
    return fresh('tasks', `t${index}`, {
      title: `${names[index % names.length]}${index % 30 >= names.length ? `, участок ${Math.floor((index % 30) / names.length) + 1}` : ''}`, stageId: stage,
      assignee: index % 4 ? people[index % 3][0] : '', start: iso(start + at * DAY), due: iso(due), status, doneOn: status === 'done' ? iso(due) : '',
      files: status === 'done' ? take(1, 'rabota') : [],
    }, start + at * DAY);
  });
  state.checks = state.checks.map((check, index) => (index === 0 || index === 4 ? { ...check, updated: now, date: iso(start + 100 * DAY), by: people[0][0] } : check));
  state.budget = STAGES.flatMap(({ id }, index) => [['materials', 'Материалы'], ['works', 'Работы']].map(([category, title], n) =>
    fresh('budget', `b${index}-${n}`, { title: `${title}: ${STAGES[index].title.toLowerCase()}`, stageId: id, category, plan: (index + 2) * 9000 - n * 4000 })));
  state.expenses = Array.from({ length: expenses }, (_, index) => {
    const [title, category, amount] = GOODS[index % GOODS.length];
    const at = Math.floor((index * 300) / expenses);
    const stage = Math.min(STAGES.length - 1, Math.floor(at / length));
    return fresh('expenses', `e${index}`, {
      title, category, date: iso(start + at * DAY), amount: Math.round((amount / 8) * (1 + (index % 7) / 5) * 100) / 100, stageId: STAGES[stage].id,
      currency: index % 40 === 7 ? 'USD' : 'BYN', budgetId: ['materials', 'works'].includes(category) ? `b${stage}-${category === 'works' ? 1 : 0}` : '',
      contactId: `c${index % people.length}`, files: index % 6 === 0 ? take(1, 'chek') : [],
    }, start + at * DAY);
  });
  state.materials = [['Металлочерепица', 'roof', 'м²', 240, 120, 41], ['Утеплитель 150 мм', 'facade', 'уп.', 62, 0, 78.5], ['Кабель ВВГ 3×2,5', 'engineering', 'м', 800, 800, 2.9], ['Труба PEX 16', 'engineering', 'м', 600, 200, 3.1]]
    .map(([title, stageId, unit, qty, bought, price], index) => fresh('materials', `m${index}`,
      { title, stageId, unit, qty, bought, price, used: Math.floor(bought / 3), status: bought >= qty ? 'stock' : 'need', due: iso(now + (4 + index * 9) * DAY), contactId: 'c3' }));
  state.payments = [['Аванс кровельщикам', 3, 3500], ['Окна, вторая часть', 21, 6200], ['Электрик, расчёт', 40, 1800]].map(([title, days, amount], index) =>
    fresh('payments', `p${index}`, { title, due: iso(now + days * DAY), amount, stageId: 'roof', contactId: `c${2 - index}` }));
  state.orders = [['Кладка стен', 'c0', 'accepted', 118, 46], ['Монтаж кровли', 'c2', 'doing', 240, 32]].map(([title, contactId, status, qty, rate], index) =>
    fresh('orders', `o${index}`, { title, contactId, status, qty, rate, stageId: index ? 'roof' : 'frame', due: iso(now + (index ? 12 : -80) * DAY), accepted: index ? '' : iso(now - 78 * DAY) }));
  state.documents = seeds.documents.map(({ id, title, category }, index) => fresh('documents', id,
    { title, category, status: index < 7 ? 'ready' : 'none', due: index < 7 ? '' : iso(now + index * 20 * DAY), number: index < 7 ? `${index + 10}/25` : '' }));
  state.defects = ['Трещина в перемычке', 'Скол блока у окна', 'Щель у мауэрлата', 'Подтёк у трубы', 'Кабель без гофры'].map((title, index) =>
    fresh('defects', `d${index}`, { title, stageId: index < 2 ? 'frame' : 'roof', roomId: `r${index}`, date: iso(now - (30 - index * 4) * DAY), due: iso(now + (index * 5 - 6) * DAY),
      severity: ['high', 'low', 'blocker', 'medium', 'medium'][index], status: ['open', 'accepted', 'open', 'doing', 'fixed'][index], assignee: people[index % 3][0], files: take(2, 'defekt') }));
  state.risks = seeds.risks.map(({ id, ...record }) => fresh('risks', id, record));
  state.decisions = [['Газобетон D500, 400 мм', 'Тепло без дополнительного утепления, быстрая кладка', 'Керамический блок: дороже и дольше ждать'], ['Кровля двускатная', 'Проще узлы и дешевле', 'Вальмовая']]
    .map(([title, reason, alternatives], index) => fresh('decisions', `s${index}`, { title, reason, alternatives, date: iso(start + index * 40 * DAY), status: 'accepted' }));
  state.criteria = seeds.criteria.map(({ id, ...record }) => fresh('criteria', id, { ...record, status: ['zero', 'foundation', 'basement', 'frame'].includes(record.stageId) ? 'yes' : 'no' }));
  state.lists = seeds.lists.map(({ id, ...record }, index) => fresh('lists', id, { ...record, status: index < 3 ? 'yes' : 'no' }));
  state.diary = Array.from({ length: 90 }, (_, index) => fresh('diary', `n${index}`, {
    title: ['Привезли блоки, разгрузили краном.', 'Дождь с обеда, накрыли стены плёнкой.', 'Закончили ряд, проверили уровнем.'][index % 3],
    date: iso(now - index * 3 * DAY), stageId: STAGES[Math.max(0, 4 - Math.floor(index / 20))].id, weather: ['+12, ясно', '+6, дождь', ''][index % 3], files: take(3, 'dnevnik'),
  }));
  // Остаток фото — в дневник по дням, чтобы набралось заданное число.
  for (let index = 0; photo < photos; index = (index + 1) % state.diary.length) state.diary[index].files.push(...take(2, 'dnevnik'));
  state.log = Array.from({ length: Math.min(3000, tasks + expenses) }, (_, index) => ({ id: `l${index}`, updated: Math.round(start + (index * 300 * DAY) / (tasks + expenses)),
    ...blank('log', { by: index % 2 ? 'Телефон' : 'Компьютер', kind: 'expenses', record: `e${index % expenses}`, action: 'add', title: GOODS[index % GOODS.length][0] }) }));
  return state;
}

module.exports = { volume };
