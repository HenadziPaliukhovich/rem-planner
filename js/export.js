// Текстовые форматы для других программ: таблицы CSV и календарь iCalendar.
(function (root) {
  'use strict';

  // Ячейку, похожую на формулу, Excel выполнил бы, поэтому перед ней ставится апостроф.
  function csvCell(value) {
    if (typeof value === 'number') return String(value).replace('.', ',');
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  // Точка с запятой и BOM — так файл открывается в русском Excel без настройки.
  const csv = (rows) => `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;

  const icsText = (text) => text.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

  // Строка iCalendar — не длиннее 75 байт, продолжение начинается с пробела.
  function foldLine(line) {
    const encoder = new TextEncoder();
    const parts = [];
    let part = '';
    let size = 0;
    for (const char of line) {
      const bytes = encoder.encode(char).length;
      if (size + bytes > 74) {
        parts.push(part);
        part = '';
        size = 0;
      }
      part += char;
      size += bytes;
    }
    return [...parts, part].join('\r\n ');
  }

  // События на весь день с напоминанием в 9 утра накануне.
  function ics(events, now = new Date()) {
    const { addDays } = root.Rem.calc;
    const day = (iso) => iso.replaceAll('-', '');
    const stamp = `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Rem-Planner//RU', 'CALSCALE:GREGORIAN'];
    for (const event of events) {
      const summary = `${event.title} (${event.what})`;
      const suffix = event.what === 'документ действует до' ? '-until' : '';
      lines.push('BEGIN:VEVENT', `UID:${event.kind}-${event.id}${suffix}@rem-planner`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${day(event.date)}`, `DTEND;VALUE=DATE:${day(addDays(event.date, 1))}`,
        `SUMMARY:${icsText(summary)}`, 'TRANSP:TRANSPARENT',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15H', `DESCRIPTION:${icsText(summary)}`, 'END:VALARM', 'END:VEVENT');
    }
    return `${[...lines, 'END:VCALENDAR'].map(foldLine).join('\r\n')}\r\n`;
  }

  root.Rem = root.Rem || {};
  root.Rem.exporter = { csv, ics };
})(globalThis);
