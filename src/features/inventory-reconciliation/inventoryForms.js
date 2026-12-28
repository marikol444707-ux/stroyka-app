/* global BigInt */
import { docEsc } from '../../utils/documentFormatUtils';
import { formatRuDate } from '../../utils/ruDate';

export const inventoryForms = [
  { id: 'ИНВ-3', label: 'ИНВ-3 · Опись', code: '0317004', title: 'Инвентаризационная опись товарно-материальных ценностей' },
  { id: 'ИНВ-19', label: 'ИНВ-19 · Расхождения', code: '0317017', title: 'Сличительная ведомость результатов инвентаризации товарно-материальных ценностей' },
];

const field = value => docEsc(String(value ?? '').trim() || '________________');
const owner = row => row.company_id ?? row.companyId;
const positive = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;

// The reconciliation endpoint scopes the snapshot to one company. Legacy rows
// additionally carry explicit inventory and company IDs, both of which must match.
function checkScope(inventory, rows, companyId, inventoryId) {
  const tenant = Number(companyId);
  const same = id => Number(id) === tenant;
  const belongs = id => Number(id) === Number(inventoryId);
  if (!positive(tenant) || !positive(inventoryId) || !inventory || !belongs(inventory.id)
    || (owner(inventory) != null && !same(owner(inventory)))
    || (inventory.company?.id != null && !same(inventory.company.id))
    || (inventory.draftCompany && (!inventory.legacy || inventory.status !== 'Открыта' || !same(inventory.draftCompany.id)))
    || (inventory.legacy && !same(owner(inventory))) || !Array.isArray(rows)
    || rows.some(row => !row || (owner(row) != null && !same(owner(row)))
      || (row.inventory_id != null && !belongs(row.inventory_id))
      || (inventory.legacy && (!same(owner(row)) || !belongs(row.inventory_id))))) {
    throw new Error('Проверьте выбранную компанию и номер ведомости.');
  }
}

// Legacy counts are floats (including scientific notation). Align each pair
// to its own decimal scale, so a small difference never rounds to a false zero.
function decimal(value, legacy) {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim().replace(',', '.');
  const match = /^(-?\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(raw);
  if (!match || raw.length > 350 || !Number.isFinite(Number(raw))
    || Math.abs(Number(match[3] || 0)) > 324
    || (!legacy && (match[3] || (match[2] || '').length > 6))) {
    throw new Error('Проверьте количества материалов в ведомости.');
  }
  return { digits: match[1] + (match[2] || ''), scale: (match[2] || '').length - Number(match[3] || 0) };
}

function quantities(row, legacy) {
  const count = decimal(row.actual, legacy), expected = decimal(row.expected, legacy);
  const scale = Math.max(0, count?.scale || 0, expected?.scale || 0);
  const units = part => part && BigInt(part.digits + '0'.repeat(scale - part.scale));
  const actual = units(count), book = units(expected);
  const delta = actual == null || book == null ? null : actual - book;
  return { row, actual, book, delta, scale };
}

function qty(value, scale) {
  if (value == null) return '';
  const digits = String(value < 0 ? -value : value).padStart(scale + 1, '0');
  const fraction = scale ? digits.slice(-scale).replace(/0+$/, '') : '';
  return (value < 0 ? '-' : '') + digits.slice(0, digits.length - scale) + (fraction ? ',' + fraction : '');
}
const border = 'border:1px solid #555;padding:3px;overflow-wrap:anywhere';
const blankRows = count => Array.from({length: count}, () => []);
function table(headers, rows, start = 1) {
  const widths = start === 1
    ? headers.map((header, i) => header.startsWith('Наименование') ? 21 : i === 0 ? 4 : 75 / (headers.length - 2))
    : headers.map((_, i) => i === 0 ? 5 : 95 / (headers.length - 1));
  const columns = widths.map(width => '<col style="width:' + width + '%"/>').join('');
  const heading = headers.map((header, i) => '<th style="' + border + '">' + docEsc(header)
    + '<br/>' + (start > 1 && i === 0 ? '№' : i + start) + '</th>').join('');
  const body = rows.map(row => '<tr style="break-inside:avoid">'
    + headers.map((_, i) => '<td style="' + border + ';height:17px">' + docEsc(row[i]) + '</td>').join('') + '</tr>').join('');
  return '<div style="max-width:100%;overflow-x:auto"><table style="width:100%;min-width:625px;table-layout:fixed;border-collapse:collapse;font-size:10px">'
    + '<colgroup>' + columns + '</colgroup><thead><tr>' + heading + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function description(row) {
  return [row.name || row.material_name || row.materialName, row.package].filter(Boolean).join(' · ');
}

function inventoryList(materials) {
  const entries = materials.map(({row, book, actual, scale}, i) => [
    i + 1, '', description(row), row.itemCode, row.okei, row.unit, '', row.inventoryNumber, row.passportNumber,
    qty(actual, scale), '', qty(book, scale), '',
  ]);
  return '<p style="margin:7px 0"><b>Расписка.</b> Все приходные и расходные документы переданы в бухгалтерию, поступившие ценности оприходованы, выбывшие списаны.</p>'
    + '<p style="margin:7px 0">Материально ответственное лицо ____________________ / ____________________</p>'
    + table(['№ п/п','Счёт','Наименование, характеристика','Код ТМЦ','ОКЕИ','Ед. изм.','Цена, руб.','Инв. №','Паспорт №',
      'Факт, кол-во','Факт, руб.','По учёту, кол-во','По учёту, руб.'], entries.length ? entries : blankRows(4))
    + '<p style="margin:7px 0">Позиций в описи — ' + entries.length + '. Итоговая стоимость по факту __________ руб., по учёту __________ руб.</p>'
    + '<p style="margin:7px 0">Всего по описи прописью ______________________________________________</p>'
    + '<p style="margin:7px 0">Председатель комиссии ____________________ / ____________________</p>'
    + '<p style="margin:7px 0">Члены комиссии ____________________ / ____________________　 ____________________ / ____________________</p>'
    + signatures('Ценности проверены в моём присутствии и приняты на ответственное хранение. Замечания ____________________');
}

function comparison(materials, incomplete) {
  const differences = materials.filter(item => item.delta != null && item.delta !== 0n);
  const entries = differences.map(({row, delta, scale}, i) => [
    i + 1, description(row), row.itemCode, row.okei, row.unit, row.inventoryNumber, row.passportNumber,
    delta > 0 ? qty(delta, scale) : '', '', delta < 0 ? qty(-delta, scale) : '', '',
  ]);
  const continuation = entries.length ? entries.map(([number]) => [number]) : blankRows(3);
  const complete = materials.length > 0 && !incomplete;
  return '<p style="margin:7px 0">Основание — инвентаризационная опись. Номер и дата ____________________</p>'
    + table(['№ п/п','Наименование, характеристика','Код ТМЦ','ОКЕИ','Ед. изм.','Инв. №','Паспорт №',
      'Излишек, кол-во','Излишек, руб.','Недостача, кол-во','Недостача, руб.'], entries.length ? entries : blankRows(3))
    + (complete && !entries.length ? '<p style="margin:7px 0">Расхождений по материалам нет.</p>' : '')
    + '<p style="margin:7px 0">Позиций с излишком — ' + differences.filter(item => item.delta > 0).length
    + ', с недостачей — ' + differences.filter(item => item.delta < 0).length + '. По сумме __________ / __________ руб.</p>'
    + '<h4>Уточнение записей в учёте и пересортица</h4>'
    + table(['Строка','Излишек, кол-во','Сумма, руб.','Счёт','Недостача, кол-во','Сумма, руб.','Счёт',
      'Зачтено излишков','Сумма, руб.','№ зачёта','Покрыто недостач','Сумма, руб.','№ зачёта'], continuation, 11)
    + '<h4>Окончательные результаты после решения комиссии</h4>'
    + table(['Строка','К оприходованию','Сумма, руб.','Счёт','Недостача 1','Сумма, руб.','Недостача 2','Сумма, руб.',
      'Недостача 3','Сумма, руб.'], continuation, 23)
    + signatures('Бухгалтер ____________________ / ____________________', 'С результатами сличения ознакомлен(а).');
}

function signatures(...lines) {
  return '<div style="break-inside:avoid">' + lines.map(line => '<p style="margin:7px 0">' + docEsc(line) + '</p>').join('')
    + '<p style="margin:7px 0">Материально ответственное лицо ____________________ / ____________________</p>'
    + '<p style="margin:7px 0">Дата __________　 Должность, подпись, расшифровка подписи</p></div>';
}

export function buildInventoryForm(formId, data, companyId, inventoryId) {
  const form = inventoryForms.find(item => item.id === formId);
  if (!form) throw new Error('Выберите форму инвентаризации.');
  const { inventory, rows } = data;
  checkScope(inventory, rows, companyId, inventoryId);
  const activeLegacy = inventory.legacy && inventory.status === 'Открыта';
  const company = inventory.company || (activeLegacy ? inventory.draftCompany : null) || {};
  const ordered = inventory.legacy ? [...rows].sort((a,b) => Number(a.id) - Number(b.id)) : rows;
  const materials = ordered.filter(row => row.kind === 'material' || (inventory.legacy && !row.kind))
    .map(row => quantities(row, inventory.legacy));
  const incomplete = materials.filter(item => item.delta == null).length;
  const okpo = String(company.okpo || '');
  // The stored inventory snapshot contains no accounting prices or approved
  // accounting offsets. Leave those cells for the source documents.
  return '<section class="document-owned-requisites" style="color:#172332;overflow-wrap:anywhere;font:12px Arial,sans-serif">'
    + '<p style="text-align:right">Форма № ' + form.id + ' · ОКУД ' + form.code + '</p>'
    + '<h2 style="text-align:center;font-size:17px">' + form.title + '</h2>'
    + '<p style="margin:7px 0">Организация — ' + field(company.fullName || company.shortName) + ' · ОКПО ' + field(/^\d{8}(?:\d{2})?$/.test(okpo) ? okpo : '') + '</p>'
    + '<p style="margin:7px 0">Подразделение, место хранения — ' + field(inventory.project) + '</p>'
    + '<p style="margin:7px 0">Документ № __________ от __________　 Основание (приказ) № __________ от __________</p>'
    + '<p style="margin:7px 0">Начало __________　 Окончание __________　 Ведомость № ' + field(inventory.id) + ' от ' + field(formatRuDate(inventory.date)) + '</p>'
    + '<p style="margin:7px 0"><b>Статус исходной ведомости</b> — ' + field(inventory.status || (inventory.legacy ? 'Архивная ведомость' : 'Черновик')) + '</p>'
    + (activeLegacy ? '<p style="margin:7px 0">Открытая ведомость прежнего формата. Черновик по сохранённым строкам пересчёта. Реквизиты из текущей карточки компании, не зафиксированы при создании.</p>'
      : inventory.legacy ? '<p style="margin:7px 0">Прежняя ведомость. Включены только сохранённые строки пересчёта.</p>' : '')
    + (!inventory.legacy && !/^\d{8}(?:\d{2})?$/.test(okpo) ? '<p>ОКПО не зафиксирован на дату начала сверки.</p>' : '')
    + (materials.length ? '' : '<p style="margin:7px 0">Нет строк материалов. Бланк для ручного заполнения.</p>')
    + (incomplete ? '<p style="margin:7px 0"><b>Пересчёт не завершён.</b> Позиции без учёта или факта — ' + incomplete + '. Эти позиции не включены в расчёт расхождений.</p>' : '')
    + (rows.some(row => row.kind === 'tool') ? '<p style="margin:7px 0">Инструменты показаны отдельно в общей ведомости.</p>' : '')
    + '<p style="margin:7px 0">Цены и суммы заполняются по данным бухгалтерского учёта.</p>'
    + (form.id === 'ИНВ-3' ? inventoryList(materials) : comparison(materials, incomplete))
    + '</section>';
}
