// Документы, дефекты, риски, решения и дневник.
(function (root) {
  'use strict';

  const { el, button } = root.Rem.ui;
  const { optionsOf } = root.Rem.model;
  const seeds = root.Rem.seeds;
  const core = root.Rem.core;
  const { app, today, showDate, showDays, stageTitle, optionTitle, refTitle, empty, fact, card, cards, row,
    addButton, editButton, deleteButton, statusSelect } = core;

  function renderDocuments() {
    const all = app.state.documents;
    const list = core.filtered('documents', all);
    const ready = all.filter((doc) => doc.status === 'ready').length;
    return [
      row(addButton('documents', 'Добавить документ', 'Новый документ'),
        core.seedButton('documents', seeds.documents, 'Добавить типовой список (Беларусь)')),
      all.length ? core.filterBar('documents', [['category', 'Категория', optionsOf('documents', 'category')], ['status', 'Статус', optionsOf('documents', 'status')]]) : null,
      el('p', {}, all.length ? `Получено: ${ready} из ${all.length}.` : 'Документов пока нет.'),
      empty('Типовой список — ориентир. Точный перечень и сроки для вашего участка уточните в исполкоме.'),
      cards(list.map((doc) => {
        const expired = doc.until && doc.until < today();
        const late = doc.status !== 'ready' && doc.due && doc.due < today();
        return card('documents', doc, [
          fact('Категория', optionTitle('documents', 'category', doc.category)),
          fact('Номер', doc.number),
          fact('Получить до', doc.due && showDate(doc.due) + (late ? ' — просрочено' : '')),
          fact('Дата документа', doc.issued && showDate(doc.issued)),
          fact('Действует до', doc.until && `${showDate(doc.until)} (${expired ? 'срок истёк' : showDays(doc.until)})`),
          fact('Куда обращаться', refTitle('contacts', doc.contactId)),
          fact('Заметка', doc.note), core.link(doc.link),
        ], [statusSelect('documents', doc), editButton('documents', doc, 'Изменить документ'), deleteButton('documents', doc)],
        expired || late ? 'overdue' : doc.status === 'ready' ? 'done' : '');
      })),
    ];
  }

  // История записи берётся из общего журнала изменений.
  function history(kind, id) {
    const entries = app.state.log.filter((entry) => entry.kind === kind && entry.record === id).reverse();
    if (!entries.length) return null;
    return el('details', { class: 'history' }, el('summary', { id: `history-${id}` }, `История: ${entries.length}`), root.Rem.views.log.entries(entries, false));
  }

  function renderDefects() {
    const all = app.state.defects;
    const order = optionsOf('defects', 'severity').map(([key]) => key);
    const isOpen = (defect) => ['open', 'doing'].includes(defect.status);
    // Сначала незакрытые, среди них — самые критичные.
    const list = core.filtered('defects', all)
      .sort((a, b) => isOpen(b) - isOpen(a) || order.indexOf(a.severity) - order.indexOf(b.severity));
    return [
      row(addButton('defects', 'Добавить дефект', 'Новый дефект', () => ({ date: today(), severity: 'medium' }))),
      all.length ? core.filterBar('defects', [['status', 'Статус', optionsOf('defects', 'status')], ['severity', 'Критичность', optionsOf('defects', 'severity')], core.stageFilter])
        : empty('Дефектов пока нет.'),
      cards(list.map((defect) => {
        const mark = app.state.marks.find((item) => item.type === 'defect' && item.defectId === defect.id);
        const late = isOpen(defect) && defect.due && defect.due < today();
        return card('defects', defect, [
          fact('Критичность', optionTitle('defects', 'severity', defect.severity)),
          fact('Этап', defect.stageId && stageTitle(defect.stageId)),
          fact('Помещение', refTitle('rooms', defect.roomId)),
          fact('Где', defect.location),
          fact('Ответственный', defect.assignee),
          fact('Обнаружен', defect.date && showDate(defect.date)),
          fact('Устранить до', defect.due && showDate(defect.due) + (late ? ' — просрочено' : '')),
          history('defects', defect.id),
        ], [statusSelect('defects', defect),
          mark ? button('На плане', () => core.go('plan', 'marks', mark.id), { id: `plan-${defect.id}` })
            : button('Отметить на плане', () => {
              const room = app.state.rooms.find((item) => item.id === defect.roomId);
              core.openNew('marks', 'Место дефекта', { type: 'defect', defectId: defect.id, w: 0.4, h: 0.4,
                floor: room?.floor || '1', x: room ? Math.round((room.x + room.w / 2) * 10) / 10 : 0, y: room ? Math.round((room.y + room.h / 2) * 10) / 10 : 0 });
            }, { id: `plan-${defect.id}` }),
          editButton('defects', defect, 'Изменить дефект'), deleteButton('defects', defect)],
        late ? 'overdue' : defect.status === 'accepted' ? 'done' : '');
      })),
    ];
  }

  function renderRisks() {
    const score = (risk) => risk.probability * risk.impact;
    const list = [...app.state.risks].sort((a, b) => (b.status === 'open') - (a.status === 'open') || score(b) - score(a));
    return [
      row(addButton('risks', 'Добавить риск', 'Новый риск'), core.seedButton('risks', seeds.risks, 'Добавить примеры')),
      list.length ? empty('Оценка = вероятность × влияние, от 1 до 9. Сначала самые опасные.') : empty('Рисков пока нет.'),
      cards(list.map((risk) => card('risks', risk, [
        fact('Оценка', `${score(risk)} из 9 (вероятность: ${optionTitle('risks', 'probability', risk.probability).toLowerCase()}, влияние: ${optionTitle('risks', 'impact', risk.impact).toLowerCase()})`),
        fact('Этап', risk.stageId && stageTitle(risk.stageId)),
        fact('Что делаем', risk.mitigation), fact('Кто следит', risk.assignee),
      ], [statusSelect('risks', risk), editButton('risks', risk, 'Изменить риск'), deleteButton('risks', risk)],
      risk.status === 'closed' ? 'done' : risk.status === 'happened' || score(risk) >= 6 ? 'overdue' : ''))),
    ];
  }

  function renderDecisions() {
    const { decisions } = app.state;
    return [
      row(addButton('decisions', 'Добавить решение', 'Новое решение', () => ({ date: today(), status: 'accepted' }))),
      decisions.length ? null : empty('Решений пока нет. Например: тип фундамента, марка газобетона, схема отопления, тип кровли.'),
      cards([...decisions].sort(core.byDate('date', true)).map((decision) => card('decisions', decision, [
        fact('Когда', decision.date && showDate(decision.date)),
        fact('Почему', decision.reason),
        fact('Отклонённые альтернативы', decision.alternatives),
        history('decisions', decision.id),
      ], [statusSelect('decisions', decision), editButton('decisions', decision, 'Изменить решение'),
        deleteButton('decisions', decision)]))),
    ];
  }

  function renderDiary() {
    const all = app.state.diary;
    const add = addButton('diary', 'Добавить запись', 'Новая запись', () => ({ date: today() }));
    if (!all.length) return [row(add), empty('Записей пока нет. Пишите, что происходило на стройке, и прикладывайте фото. На телефоне текст можно надиктовать с клавиатуры.')];
    const list = core.filtered('diary', all).sort(core.byDate('date', true));
    return [row(add), core.filterBar('diary', [core.stageFilter]),
      cards(list.map((entry) => card('diary', entry, [
        fact('Дата', showDate(entry.date)), fact('Этап', entry.stageId && stageTitle(entry.stageId)), fact('Погода', entry.weather),
      ], [editButton('diary', entry, 'Изменить запись'), deleteButton('diary', entry)])))];
  }

  Object.assign(root.Rem.views, {
    documents: { render: renderDocuments }, defects: { render: renderDefects }, risks: { render: renderRisks },
    decisions: { render: renderDecisions }, diary: { render: renderDiary },
  });
})(globalThis);
