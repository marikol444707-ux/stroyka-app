import {docEsc} from '../documentFormatUtils';
import {positiveStoredId} from '../../features/estimates/projectEstimateOwnership';

const roles = new Set(['директор', 'зам_директора', 'бухгалтер']);
export function waybillCompanyId(context) {
  const id = positiveStoredId(context?.selectedCompanyId);
  return context?.mode === 'company' && !context.loading && !context.error
    && id && positiveStoredId(context.selectedCompany?.companyId) === id
    && roles.has(context.selectedCompany?.role) ? id : null;
}

const blank = '________________________________';
const row = (label, value) => '<tr><th style="text-align:left;width:42%">' + docEsc(label)
  + '</th><td>' + docEsc(String(value ?? '').trim() || blank) + '</td></tr>';
const table = rows => '<table>' + rows.map(([label,value]) => row(label,value)).join('') + '</table>';

// Paper draft only. No driver registry, odometer or examination evidence is
// assumed. A company profile is usable only for its immutable selected ID.
export function buildWaybillDraft(context, profile) {
  const companyId = waybillCompanyId(context);
  if (!companyId || positiveStoredId(profile?.companyId) !== companyId
      || !String(profile?.fullName || '').trim()) return null;

  return '<section class="document-owned-requisites" data-waybill-company-id="' + companyId + '"><h2>Путевой лист — бланк для заполнения</h2>'
    + '<p>Приказ Минтранса России от 28.09.2022 № 390 (ред. от 05.05.2023). '
    + 'Бланк не подтверждает выпуск ТС, осмотры или выполнение рейса. Заполняется фактическими сведениями и подписями ответственных лиц.</p>'
    + table([
      ['Номер путевого листа'], ['Срок действия (дата или с / по)'],
      ['Лицо, оформляющее путевой лист (полное наименование / ФИО)',profile.fullName],
      ['Адрес',profile.legalAddress], ['Телефон',profile.phone], ['ОГРН / ОГРНИП',profile.ogrn || profile.ogrnip],
      ['Вид перевозки (коммерческая / собственные нужды / спецтранспорт)'],
      ['Сообщение (городское / пригородное / междугородное)'],
    ])
    + '<h3>Транспортное средство</h3>' + table([
      ['Тип, марка и модель ТС'], ['Государственный регистрационный номер'],
      ['Прицеп / полуприцеп: марка, модель, номер (если есть)'],
      ['Контроль технического состояния (если обязателен): дата, время, результат'],
      ['Лицо, проводившее контроль: ФИО, подпись'],
      ['Выпуск на линию: дата и время'], ['Одометр при выпуске, км'],
      ['Возврат с линии: дата и время'], ['Одометр при возврате, км'],
      ['Приём-передача другому водителю: дата, время, одометр (если применимо)'],
      ['Ответственный за выпуск / возврат: ФИО, подпись'],
    ])
    + '<h3>Водитель (сведения и отметки по каждому водителю)</h3>' + table([
      ['Фамилия, имя, отчество (при наличии)'],
      ['Водительское удостоверение: серия, номер, дата выдачи'], ['СНИЛС'],
      ['Медосмотр перед рейсом / сменой: дата, время, результат'],
      ['Медосмотр после рейса / смены (если обязателен): дата, время, результат'],
      ['Медицинский работник: ФИО, подпись / печать при наличии'],
      ['Подпись водителя'],
    ])
    + '<h3>Задание и фактическая работа (дополнительные сведения)</h3>' + table([
      ['Объект / маршрут / груз'], ['Начало и окончание работы'], ['Пробег / моточасы (если ведётся учёт)'],
      ['Топливо: остаток, выдача, расход'], ['Примечания'],
    ]) + '<p>Дополнительные водители и рейсы оформляются с сохранением всех обязательных сведений. '
    + 'Путевой лист не заменяет транспортную накладную.</p></section>';
}
