import { docEsc } from '../../utils/documentFormatUtils';

import { businessDate } from '../../utils/moscowTime';

export function customerStatementPeriod(rows = [], zone) {
  const days = rows.map(row => row?.confirmedAt || row?.date || row?.workDate || row?.acceptedAt
    ? businessDate(row.confirmedAt || row.date || row.workDate || row.acceptedAt, zone)
    : '')
    .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')))
    .sort();
  if (!days.length) return null;
  const monthStart = day => day.slice(0, 7) + '-01';
  const monthEnd = day => {
    const [year, month] = day.slice(0, 7).split('-').map(Number);
    return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  };
  return {from: monthStart(days[0]), to: monthEnd(days[days.length - 1])};
}

const displayPeriod = period => {
  if (!period?.from || !period?.to) return '';
  const format = value => {
    const text = String(value).slice(0, 10);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : text;
  };
  return `Отчётный период: ${format(period.from)} — ${format(period.to)}`;
};

const money = value => Number(value).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sum = rows => rows.reduce((cents, row) => cents + Math.round(row.total * 100), 0) / 100;

export function buildCustomerActPreview(project, data, kind) {
  const sections = [
    ['Работы по смете', data.sourceItems],
    ['Дополнительные объёмы', data.additionalVolumeItems],
    ['Работы вне сметы', data.outsideEstimateItems],
  ];
  let html = `<h2>Расчёт для ${kind === 'ks3' ? 'КС-3' : 'КС-2'}</h2><p>Объект: ${docEsc(project.name)}</p>`;
  const period = displayPeriod(data.period);
  if (period) html += `<p>${docEsc(period)}</p>`;
  const excluded = Array.isArray(data.excludedEntries) ? data.excludedEntries : [];
  html += excluded.length
    ? '<p role="alert">Частичный расчёт. Не включены работы без связи со сметой: №' + excluded.join(', №') + '.</p>'
    : '<p>Предварительный расчёт по всем подтверждённым работам. Подписанные документы доступны в разделе документов.</p>';
  for (const [title, rows] of sections) {
    if (!rows.length) continue;
    html += `<h3>${title}</h3><table><thead><tr><th>Работа</th>${kind === 'ks3' ? '' : '<th>Ед.</th><th>Объём</th><th>Цена, ₽</th>'}<th>Сумма, ₽</th></tr></thead><tbody>`;
    for (const row of rows) {
      html += `<tr><td>${docEsc(row.description)}</td>`;
      if (kind !== 'ks3') html += `<td>${docEsc(row.unit || '')}</td><td>${Number(row.quantity).toLocaleString('ru-RU', { maximumFractionDigits: 6 })}</td><td>${money(row.pricePerUnit)}</td>`;
      html += `<td>${money(row.total)}</td></tr>`;
    }
    html += `</tbody></table><p>Итого по разделу: ${money(sum(rows))} ₽</p>`;
  }
  html += `<p><b>Итого выполнено: ${money(sum(sections.flatMap(([, rows]) => rows)))} ₽</b></p>`;
  return html;
}
