import { docEsc } from '../../utils/documentFormatUtils';

import { businessDate } from '../../utils/moscowTime';

export function customerStatementPeriod(rows = [], zone) {
  const days = rows.map(row => row?.confirmedAt || row?.date || row?.workDate || row?.acceptedAt
    ? businessDate(row.confirmedAt || row.date || row.workDate || row.acceptedAt, zone)
    : '')
    .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')))
    .sort();
  if (!days.length) return null;
  // Keep the period aligned with the signed rows shown in the preview. Do not
  // expand a short internal settlement day to the whole calendar month.
  return {from: days[0], to: days[days.length - 1]};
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
    : '<p>Предварительный расчёт по работам из подписанных актов. Подписанные документы доступны в разделе документов.</p>';
  for (const [title, rows] of sections) {
    if (!rows.length) continue;
    const cell = 'padding:8px 10px;border:1px solid #cbd5e1;text-align:left;vertical-align:top';
    const amount = cell + ';white-space:nowrap;text-align:right';
    html += `<h3>${title}</h3><div class="customer-ks-scroll" role="region" aria-label="Таблица расчёта ${kind === 'ks3' ? 'КС-3' : 'КС-2'} — горизонтальная прокрутка" tabindex="0"><table class="customer-ks-table"><thead><tr><th style="${cell}">Работа</th>${kind === 'ks3' ? '' : `<th style="${cell}">Ед.</th><th style="${amount}">Объём</th><th style="${amount}">Цена, ₽</th>`}<th style="${amount}">Сумма, ₽</th></tr></thead><tbody>`;
    for (const row of rows) {
      html += `<tr><td style="${cell}">${docEsc(row.description)}</td>`;
      if (kind !== 'ks3') html += `<td style="${cell}">${docEsc(row.unit || '')}</td><td style="${amount}">${Number(row.quantity).toLocaleString('ru-RU', { maximumFractionDigits: 6 })}</td><td style="${amount}">${money(row.pricePerUnit)}</td>`;
      html += `<td style="${amount}">${money(row.total)}</td></tr>`;
    }
    html += `</tbody></table></div><p>Итого по разделу: ${money(sum(rows))} ₽</p>`;
  }
  html += `<p><b>Итого выполнено: ${money(sum(sections.flatMap(([, rows]) => rows)))} ₽</b></p>`;
  return html;
}
