import { docEsc } from '../documentFormatUtils';
import { formatQuantity } from '../formatMoney';
import { companyTitle } from '../printDocumentShared';
import { formatRuDate } from '../ruDate';

const qty = value => value == null ? '' : formatQuantity(value);
const cell = 'border:1px solid #555;padding:4px;overflow-wrap:anywhere;vertical-align:top';
function table(labels, rows) {
  const title = labels.map(label => '<th style="' + cell + '">' + docEsc(label) + '</th>').join('');
  const body = rows.map(row => '<tr style="break-inside:avoid">'
    + row.map(value => '<td style="' + cell + '">' + docEsc(value) + '</td>').join('') + '</tr>').join('');
  return '<div style="max-width:100%;overflow-x:auto"><table style="width:100%;min-width:610px;table-layout:fixed;border-collapse:collapse;font-size:10px">'
    + '<thead><tr>' + title + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function workLines(row) {
  const works = row.works || [];
  return works.map(work => [
    [formatRuDate(work.date),work.id && '№ ' + work.id,work.name].filter(Boolean).join(' · '),
    work.unit,qty(work.volume),row.name,row.unit,work.source,
    work.norm != null && work.volume > 0 ? qty(work.norm / work.volume) : '',qty(work.norm),
  ]);
}

function difference(row) {
  if (row.norm == null || row.fact == null) return '';
  const delta = Number((row.fact - row.norm).toFixed(6));
  return (delta > 0 ? '+' : '') + qty(delta);
}

export function buildM29DocContent(data = {}, context = {}) {
  const {projectName,periodFrom,periodTo,rows = []} = data;
  const org = companyTitle(context.companyRequisites,context.companyName);
  const workRows = rows.flatMap(workLines);
  const review = rows.some(row=>row.fact != null && row.norm == null);
  const physical = rows.filter(row=>row.unapproved != null);
  const reasons = rows.flatMap(row=>(row.works || []).filter(work=>work.reason).map(work =>
    [row.name,work.name,work.reason]));
  return '<section style="color:#172332;overflow-wrap:anywhere;font:12px Arial,sans-serif">'
    + '<h2 style="font-size:16px;text-align:center;margin:6px 0">М-29 · ОТЧЁТ О РАСХОДЕ ОСНОВНЫХ МАТЕРИАЛОВ</h2>'
    + '<p style="text-align:center;margin:5px 0"><b>Черновик — не подписан</b></p>'
    + '<p>Подрядчик — ' + docEsc(org) + '　 Объект — ' + docEsc(projectName) + '</p>'
    + '<p>Отчётный период с ' + docEsc(formatRuDate(periodFrom)) + ' по ' + docEsc(formatRuDate(periodTo)) + '</p>'
    + '<h3 style="font-size:13px">I. Нормативная потребность и объёмы принятых работ</h3>'
    + (workRows.length ? table(['Дата, запись ЖПР, работа','Ед. работы','Объём работ','Материал','Ед. мат.','Основание нормы',
      'На ед. работы¹','По норме за месяц'], workRows)
      + '<p>¹ Расчёт на единицу приведён для справки. Для сравнения взята сохранённая норма на весь объём работы.</p>'
      : '<p>За период нет принятых работ с указанным расходом материалов.</p>')
    + '<h3 style="font-size:13px">II. Сопоставление фактического расхода с производственными нормами</h3>'
    + (rows.length ? table(['Материал','Ед. изм.','По норме за месяц','Факт по принятым работам','Экономия (−), перерасход (+)',
      'Списать на себестоимость','Решение руководителя'], rows.map(row =>
      [row.name,row.unit,qty(row.norm),qty(row.fact),difference(row),'',''])) : '<p>Нет данных по материалам.</p>')
    + (review ? '<p><b>Нормы заполнены не для всех работ.</b> По таким материалам итоговая норма и отклонение оставлены пустыми.</p>' : '')
    + (reasons.length ? table(['Материал','Работа','Причина перерасхода по ЖПР'],reasons) : '')
    + (physical.length ? '<h4>Отдельно для сверки · фактический расход по непринятым работам</h4>'
      + table(['Материал','Ед. изм.','Зафиксировано без приёмки работы'],physical.map(row=>[row.name,row.unit,qty(row.unapproved)]))
      + '<p>Отклонение работы само по себе не возвращает материал на склад.</p>' : '')
    + (rows.length ? '<h3 style="font-size:13px">Справочно · смета объекта и движение за месяц</h3>'
      + table(['Материал','Ед. изм.','Вся смета объекта','Отпущено со склада','Подтверждено мастером','Ожидает подписи',
        'В т. ч. архивные выдачи'],rows.map(row=>[row.name,row.unit,qty(row.plan),
        ...(row.incomplete ? ['Сверить выдачи','','',''] : [qty(row.issued),qty(row.accepted),qty(row.pending),qty(row.historical)])])) : '')
    + '<div style="break-inside:avoid"><p>Производитель работ ____________________　 Проверил ПТО ____________________</p>'
    + '<p>Бухгалтер ____________________　 Утвердил ____________________　 Дата __________</p>'
    + '<p>После подписания сохраните оригинал в разделе «Настройки → Документы».</p></div></section>';
}
