import { isFinanceUser } from '../accessUtils';
import { docEsc } from '../documentFormatUtils';
import { formatMoney, formatQuantity } from '../formatMoney';
import { paymentKopecks } from '../paymentMoney';
import { qualityJournalOwnerId } from '../projectObjectLinksUtils';
import { formatRuDate } from '../ruDate';
import { identifiedInvoiceLines } from '../warehouseInvoiceSource';

const field = value => docEsc(String(value ?? '').trim() || '____________');
const positiveId = id => /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id));
const text = value => String(value ?? '').trim();
const validOkpo = value => /^\d{8}(?:\d{2})?$/.test(text(value)) ? text(value) : '';

function frozenReceiptHeader(inv) {
  const {buyer, consignee} = inv.documentParties || {};
  return {
    name: text(buyer?.fullName) || text(consignee?.companyName),
    inn: text(buyer?.inn),
    okpo: validOkpo(buyer?.okpo),
  };
}

export function receiptOrderNeedsProfile(inv) {
  const {name, okpo} = frozenReceiptHeader(inv);
  return !name || !okpo;
}

function receiptHeader(inv, context, profile) {
  const header = frozenReceiptHeader(inv);
  if (qualityJournalOwnerId(profile, 'companyId', 'company_id') !== Number(context.selectedCompanyId)) {
    return header;
  }
  const fullName = text(profile?.fullName), shortName = text(profile?.shortName);
  const inn = text(profile?.inn);
  if (!/^\d{10}(?:\d{2})?$/.test(inn) || (!fullName && !shortName)) return header;
  const names = [fullName, shortName].map(name => name.toLocaleLowerCase('ru'));
  const matches = header.inn ? header.inn === inn : !header.name || names.includes(header.name.toLocaleLowerCase('ru'));
  if (!matches) return header;
  const name = header.name || fullName || shortName;
  const okpo = header.okpo || validOkpo(profile?.okpo);
  return {...header, name, okpo, supplemented: name !== header.name || okpo !== header.okpo};
}
const quantity = value => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const n = Number(String(value).trim().replace(',', '.'));
  return String(value).trim() && Number.isFinite(n) && n >= 0 && n < 1e8
    && Number(n.toFixed(6)) === n ? n : null;
};

// A physical-only projection or a package-filtered list is not a full receipt.
// A hidden action for the wrong scope is different from a visible, blocked
// action on an authorized finance user's own invoice.
export function receiptOrderAvailability(inv, context, {reconstructed = false} = {}) {
  const company = context?.selectedCompany;
  const id = context?.selectedCompanyId;
  const ownerMatches = values => values.filter(value => value != null)
    .every(value => positiveId(value) && String(value) === String(id));
  const membershipIds = [company?.companyId, company?.company_id, company?.id];
  const invoiceIds = [inv?.companyId, inv?.company_id];
  if (context?.mode !== 'company' || context.loading || context.error
    || !positiveId(id) || !positiveId(inv?.id)
    || !membershipIds.some(value => value != null) || !ownerMatches(membershipIds)
    || !invoiceIds.some(value => value != null) || !ownerMatches(invoiceIds)
    || company?.active === false || company?.companyActive === false || !isFinanceUser(company)) {
    return {visible:false, reason:''};
  }
  const blocked = reason => ({visible:true, reason});
  if (!['Принята','К оплате','Частично оплачена','Оплачена'].includes(inv.status)
    || inv.receiptAccepted === false) return blocked('Нет подтверждённого прихода на склад.');
  if (inv.accountingRequired === false || inv.accounting_required === false)
    return blocked('Нет бухгалтерского основания для этого прихода.');
  if (inv.documentParties?.reviewRequired) return blocked('Требуется сверка сторон исходного документа.');
  if (reconstructed || !Array.isArray(inv.items) || !inv.items.length)
    return blocked('Нет сохранённых строк исходной накладной.');
  if (identifiedInvoiceLines(inv.items).length !== inv.items.length
    || !inv.items.every((row, i) => row.invoiceLineIndex === i
      && ownerMatches([row.companyId, row.company_id])
      && [row.invoiceId, row.invoice_id].every(value => value == null || String(value) === String(inv.id))))
    return blocked('Исходные строки неполные или не совпадают с накладной.');
  if (!inv.items.every(row => String(row.name || row.materialName || '').trim()
    && String(row.unit || '').trim() && quantity(row.quantity) != null
    && row.conversionStatus !== 'needs_review'
    && (row.documentQuantity == null || quantity(row.documentQuantity) != null)
    && (row.conversionStatus !== 'confirmed' || (row.documentUnit && quantity(row.documentQuantity) > 0
      && quantity(row.packageContentQuantity) > 0))))
    return blocked('Требуется сверка материала, количества или упаковок.');
  if (!inv.items.some(row => quantity(row.quantity) > 0))
    return blocked('Нет принятого количества.');
  return {visible:true, reason:''};
}

export function canPrintReceiptOrder(inv, context) {
  const {visible, reason} = receiptOrderAvailability(inv, context);
  return visible && !reason;
}

const headers = ['Материал, марка, размер','Ном. №','Код ОКЕИ','Ед. изм.','По док-ту','Принято',
  'Цена, руб.','Без НДС, руб.','НДС, руб.','С НДС, руб.','Паспорт №','№ карт.'];
const border = 'border:1px solid #555;padding:3px 1px;overflow-wrap:anywhere';
const cells = values => values.map(value => '<td style="' + border + '">' + docEsc(value) + '</td>').join('');
const rubles = cents => formatMoney(cents / 100);

function receiptLine(row) {
  const packed = row.conversionStatus === 'confirmed';
  const difference = Number(row.shortage || 0) !== 0 || Number(row.defective || 0) !== 0;
  // The backend already deducted shortages and defects and converted packs to stock units.
  const accepted = quantity(row.quantity);
  const original = quantity(row.documentQuantity) ?? (difference || packed ? null : accepted);
  const factor = packed ? quantity(row.packageContentQuantity) : 1;
  const full = (packed || !row.documentUnit || row.documentUnit === row.unit) && !difference && original > 0 && Number((original * factor).toFixed(6)) === accepted;
  const documentUnit = row.documentUnit || row.unit;
  const documented = original == null ? '' : formatQuantity(original)
    + (documentUnit !== row.unit ? ' ' + documentUnit : '');
  return { row, full, documented, accepted, price: paymentKopecks(row.price), total: paymentKopecks(row.lineTotal ?? row.total) };
}

export function buildReceiptOrder(inv, context, companyProfile) {
  if (!canPrintReceiptOrder(inv, context)) throw new Error('Проверьте компанию и исходную накладную.');
  const parties = inv.documentParties;
  const header = receiptHeader(inv, context, companyProfile);
  const lines = inv.items.map(receiptLine);
  // Invoice amounts cover the original delivery. Never allocate them across a partial receipt.
  const totals = [inv.totalBase, inv.totalVat, inv.totalWithVat].map(paymentKopecks);
  const [base, vat, gross] = totals;
  const reconciled = lines.every(line => line.full) && totals.every(value => value != null)
    && gross > 0 && base + vat === gross && (inv.vat !== 'Без НДС' || vat === 0)
    && lines.every(line => line.total != null) && lines.reduce((sum, line) => sum + line.total, 0) === gross;
  const noVat = reconciled && inv.vat === 'Без НДС';
  const body = lines.map(({row, documented, accepted, price, total}) => {
    const priced = noVat && price != null && row.conversionStatus !== 'confirmed'
      && Math.round(price * accepted) === total;
    return '<tr style="break-inside:avoid">' + cells([row.name || row.materialName, row.itemCode, row.okei,
      row.unit, documented, formatQuantity(accepted), priced ? rubles(price) : '', noVat ? rubles(total) : '',
      noVat ? '0,00' : '', reconciled ? rubles(total) : '', row.passportNumber, row.stockCardNumber]) + '</tr>';
  }).join('');
  const warehouse = inv.location === 'Основной склад' ? inv.location : inv.project || inv.location;
  return '<section class="document-owned-requisites" style="color:#172332;overflow-wrap:anywhere;font:12px Arial,sans-serif">'
    + '<p style="text-align:right">Типовая межотраслевая форма № М-4 · ОКУД 0315003</p>'
    + (companyProfile ? '<p><strong>Черновик для сверки шапки ордера</strong></p>' : '')
    + '<h2 style="text-align:center;font-size:17px">ПРИХОДНЫЙ ОРДЕР № __________</h2>'
    + '<p>Организация — ' + field(header.name) + '　 ОКПО ' + field(header.okpo) + '</p>'
    + (header.supplemented ? '<p>Недостающие реквизиты дополнены из профиля компании.</p>' : '')
    + '<p>Структурное подразделение ____________________　 Склад — ' + field(warehouse) + '</p>'
    + '<p>Дата составления __________　 Код вида операции ______　 Счёт, субсчёт ______　 Код аналитики ______</p>'
    + '<p>Поставщик — ' + field(parties?.supplier?.fullName || inv.supplierName) + '　 Код ______　 Страховая компания __________</p>'
    + '<p>Сопроводительный документ № ' + field(inv.number) + ' от ' + field(formatRuDate(inv.date))
    + '　 Платёжный документ № __________</p>'
    + '<div style="max-width:100%;overflow-x:auto"><table style="width:100%;min-width:625px;table-layout:fixed;border-collapse:collapse;font-size:10px">'
    + '<colgroup><col style="width:17%"/>' + '<col/>'.repeat(11) + '</colgroup><thead><tr>'
    + headers.map((label,i) => '<th style="' + border + '">' + label + '<br/>' + (i + 1) + '</th>').join('')
    + '</tr></thead><tbody>' + body + '<tr><td colspan="7" style="' + border + '">Итого по ордеру</td>'
    + cells(reconciled ? totals.map(rubles) : ['','','']) + cells(['','']) + '</tr></tbody></table></div>'
    + '<p>Позиций — ' + lines.length + '. Пустые графы заполнить по первичным документам.</p>'
    + (reconciled ? '' : '<p>Суммы требуют сверки по фактически принятому количеству.</p>')
    + '<div style="break-inside:avoid"><p>Принял　 ____________　 ____________　 ' + field(inv.acceptedBy) + '</p>'
    + '<p>Сдал　　 ____________　 ____________　 ________________________</p>'
    + '<p>Должность, подпись, расшифровка подписи</p></div></section>';
}
