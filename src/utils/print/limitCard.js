import { docEsc } from '../documentFormatUtils';
import { formatQuantity } from '../formatMoney';
import { formatRuDate } from '../ruDate';
import { companyTitle } from '../printDocumentShared';

const field = value => docEsc(String(value ?? '').trim() || '____________');
const qty = value => value == null || !Number.isFinite(Number(value)) ? '' : formatQuantity(value);
const border = 'border:1px solid #555;padding:5px;height:18px;overflow-wrap:anywhere;vertical-align:top';
const line = values => '<tr style="break-inside:avoid">' + values.map(value => '<td style="' + border + '">' + docEsc(value) + '</td>').join('') + '</tr>';
function table(headers, rows, width) {
  return '<div style="max-width:100%;overflow-x:auto"><table style="width:100%;min-width:' + width + 'px;table-layout:fixed;border-collapse:collapse;font-size:10px">'
    + '<thead><tr>' + headers.map(header => '<th style="' + border + '">' + docEsc(header) + '</th>').join('')
    + '</tr></thead><tbody>' + rows.map(line).join('') + '</tbody></table></div>';
}

// A card belongs to a material and a pair of responsible parties. If an
// identity is missing, keep the operation separate for manual reconciliation.
function splitCards(row) {
  if (!row.operations?.length) return [row];
  const groups = new Map();
  row.operations.forEach((op,index) => {
    const key = op.warehouse && op.receiverId != null
      ? JSON.stringify([op.warehouse, op.receiverId, op.receiver])
      : 'unconfirmed:' + index;
    if (!groups.has(key)) groups.set(key, {...row, warehouse:op.warehouse, receiver:op.receiver,
      operations:[], issued:0, accepted:0, pending:0});
    const card = groups.get(key);
    card.operations.push(op);
    card.issued += op.quantity;
    if (op.signed) card.accepted += op.quantity;
    else card.pending += op.quantity;
  });
  return [...groups.values()];
}

function materialCard(row, data) {
  const ops = row.operations || [];
  const sum = value => row.incomplete ? '' : qty(value);
  return '<section style="margin-top:16px;overflow-wrap:anywhere">'
    + '<h3 style="margin:5px 0">Материал — ' + field(row.name) + '</h3>'
    + '<p style="margin:4px 0">Номенклатурный № __________　 Код ОКЕИ ______　 Единица измерения — ' + field(row.unit) + '</p>'
    + '<p style="margin:4px 0"><b>Лимит __________</b>　 Сметный объём всего объекта — ' + field(row.hasPlan !== false ? qty(row.limit) : '') + '</p>'
    + '<p style="margin:4px 0">Отправитель ' + field(row.warehouse) + '　 Получатель ' + field(data.masterName || row.receiver) + '</p>'
    + '<p style="margin:4px 0">Счёт, субсчёт ______　 Код аналитики ______　 Учётная единица работ ______</p>'
    + (row.incomplete ? '<p><b>Есть строки без надёжного количества или единицы. Проверьте первичные документы; итог не рассчитан.</b></p>' : '')
    + '<h4 style="margin:5px 0">Отпущено</h4>'
    + table(['Дата, № выдачи','Количество','Остаток лимита','Склад, получатель','Состояние приёмки','Подпись кладовщика или получателя'],
      ops.length ? ops.map(op => [
        [formatRuDate(op.date), op.id != null ? '№ ' + op.id : ''].filter(Boolean).join(' · '),
        qty(op.quantity), '', [op.warehouse, op.receiver].filter(Boolean).join(' / '),
        (op.signed ? 'Подтверждена' : 'Ожидает подписи') + (op.historical ? ' · историческая запись' : ''), '',
      ]) : [['','','','','','']], 460)
    + '<p style="margin:5px 0">Отпущено со склада — ' + sum(row.issued) + ' · Подтверждено мастером — ' + sum(row.accepted)
    + ' · Ожидает подписи — ' + sum(row.pending) + '</p>'
    + '<h4 style="margin:5px 0">Возвращено</h4>'
    + table(['Дата','Количество','Остаток лимита','Подпись кладовщика или получателя'], [['','','',''],['','','','']], 320)
    + '<p style="margin:5px 0">Всего отпущено с учётом возврата __________　 Цена, руб. __________　 Сумма без НДС __________</p>'
    + '<p style="margin:5px 0">№ по складской картотеке __________</p>'
    + '<div style="break-inside:avoid"><p style="margin:5px 0">Установил лимит ____________________ / ____________________</p>'
    + '<p style="margin:5px 0">Заведующий складом ____________________ / ____________________</p>'
    + '<p style="margin:5px 0">Получатель ____________________ / ____________________</p></div></section>';
}

export function buildM8DocContent(data = {}, context = {}) {
  const {projectName = '', periodFrom = '', periodTo = '', rows = []} = data;
  const {companyRequisites = {}, companyName = ''} = context;
  const okpo = String(companyRequisites.okpo || '');
  const cards = rows.length ? rows.flatMap(splitCards) : [{}];
  const head = ''
    + '<p style="text-align:right;margin:4px 0">Форма № М-8 · ОКУД 0315005</p>'
    + '<h2 style="text-align:center;font-size:17px;margin:6px 0">ЛИМИТНО-ЗАБОРНАЯ КАРТА № __________</h2>'
    + '<p style="text-align:center;font-weight:700;margin:4px 0">Черновик — не подписан</p>'
    + '<p style="margin:4px 0">Организация — ' + field(companyTitle(companyRequisites, companyName))
    + '　 ОКПО ' + field(/^\d{8}(?:\d{2})?$/.test(okpo) ? okpo : '') + '</p>'
    + '<p style="margin:4px 0">Объект — ' + field(projectName) + '　 Период с ' + field(formatRuDate(periodFrom)) + ' по ' + field(formatRuDate(periodTo)) + '</p>'
    + '<p style="margin:4px 0">Дата составления __________　 Код операции ______　 Вид деятельности __________</p>'
    + '<p style="margin:5px 0">Лимит на период и его остаток заполните по утверждённому лимиту. Сметный объём дан для справки. Возвраты, цены и подписи заполните по первичным документам. Операции с разными складами или получателями вынесены в отдельные карты.</p>'
    + (rows.some(row => row.operations?.length) ? '' : '<p>Нет зарегистрированных выдач исполнителям за период в доступных данных. Перемещения на объект (М-11) не заменяют выдачу исполнителю. ' + (rows.length ? 'Сметные сведения приведены только для справки.' : 'Бланк для заполнения.') + '</p>');
  return '<section style="color:#172332;overflow-wrap:anywhere;font:12px Arial,sans-serif">'
    + cards.map((row,index) => '<section style="' + (index ? 'break-before:page;border-top:1px solid #999;margin-top:12px;padding-top:8px' : '') + '">'
      + head + materialCard(row, data)
      + '<p style="margin:6px 0">После подписания сохраните оригинал в разделе «Настройки → Документы» вашей компании.</p></section>').join('')
    + '</section>';
}
