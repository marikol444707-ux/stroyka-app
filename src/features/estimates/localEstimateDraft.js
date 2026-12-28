import { docEsc } from '../../utils/documentFormatUtils';
import { formatRub, roundKopecks } from '../../utils/formatMoney';
import { estimateItemTotal, estimateItemTypeMeta, normalizeEstimateItemType } from '../../utils/estimateUtils';
import { canSeeEstimateContractMoney, canSeeEstimateInternalMoney } from './estimateAccess';
import { projectIsClosed } from './estimateProjectScope';
import { immutableStoredProjectOwner, positiveStoredId } from './projectEstimateOwnership';

const ROLES = new Set(['директор', 'зам_директора', 'сметчик', 'главный_инженер']);
export const LOCAL_ESTIMATE_DRAFT_TITLE = 'ЛСР — черновик';
const methodologyNote = 'Для нормативного ЛСР по приказу Минстроя России от 04.08.2020 № 421/пр требуется выбрать метод и подтвердить исходные нормативы, уровень цен, индексы, состав затрат, накладные расходы и сметную прибыль.';
const missingNote = 'Нормативные реквизиты, НДС, подписи и согласование следует проверить отдельно. Итог отражает данные исходной сметы; НДС, индексы и нормативные надбавки дополнительно не начисляются.';

export function localEstimateCompanyAllows(companyContext, companyId, estimateType) {
  const id = positiveStoredId(companyId);
  const selected = companyContext?.selectedCompany;
  const role = selected?.role;
  return id !== null && companyContext?.mode === 'company'
    && !companyContext.loading && !companyContext.error
    && positiveStoredId(companyContext.selectedCompanyId) === id
    && positiveStoredId(selected?.companyId) === id
    && ROLES.has(role) && canSeeEstimateContractMoney(role)
    && (canSeeEstimateInternalMoney(role) || estimateType === 'Заказчик');
}

// Use only the fully loaded estimate from the authorized detail endpoint and an
// unambiguous project in the currently selected company. No name-based fallback.
export function localEstimateSource(estimate, projects, companyContext) {
  const companyId = positiveStoredId(estimate?.companyId);
  const projectId = positiveStoredId(estimate?.projectId);
  const estimateId = positiveStoredId(estimate?.id);
  if (!projectId || !estimateId || !localEstimateCompanyAllows(companyContext, companyId, estimate?.smetaType)
      || estimate.sectionsLoaded !== true || !Array.isArray(estimate.sections)
      || !estimate.sections.some(section => Array.isArray(section?.items) && section.items.length)) return null;
  const matches = (Array.isArray(projects) ? projects : []).filter(project => {
    const owner = immutableStoredProjectOwner(project);
    return owner?.companyId === companyId && owner.projectId === projectId;
  });
  if (matches.length !== 1 || projectIsClosed(matches[0])) return null;
  return { companyId, projectId, estimateId, projectName: immutableStoredProjectOwner(matches[0]).projectName };
}

function numeric(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const normalized = String(value).replace(/\s+/g, '').replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

const money = value => value == null ? '—' : formatRub(value);
const qty = value => value == null ? '—' : String(value).replace('.', ',');
const cents = value => Math.round(roundKopecks(value) * 100);

function hasAmount(item, type) {
  // The LSR parser emits zero placeholders for missing workbook money cells.
  // Only provenance or a nonzero amount/price makes an imported row priced.
  if (item.isImported) {
    if (item.lineTotalSource === 'explicit_zero') return true;
    const totals = (type === 'adjustment'
      ? ['lineTotal','currentTotal','total','sum','amount','totalSum']
      : ['lineTotal','currentTotal','total','totalWork','totalMaterial']);
    if (totals.some(key => numeric(item[key]) !== null && numeric(item[key]) !== 0)) return true;
    if (String(item.lineTotalSource || '').trim() && numeric(item.lineTotal) === 0) return true;
    return type !== 'adjustment' && numeric(item.quantity) !== null
      && ['priceWork','priceMaterial'].some(key => numeric(item[key]) !== null && numeric(item[key]) !== 0);
  }
  if (type === 'adjustment') {
    return ['lineTotal', 'currentTotal', 'total', 'sum', 'amount', 'totalSum'].some(key => numeric(item[key]) !== null);
  }
  return numeric(item.quantity) !== null
    && ['priceWork', 'priceMaterial'].some(key => numeric(item[key]) !== null)
    && ['priceWork', 'priceMaterial'].every(key => item[key] == null || item[key] === '' || numeric(item[key]) !== null)
    && (item.isImported || ['quantity', 'priceWork', 'priceMaterial'].every(key => (numeric(item[key]) ?? 0) >= 0));
}

export function buildLocalEstimateDraft({ estimate, projects, companyContext }) {
  const source = localEstimateSource(estimate, projects, companyContext);
  if (!source) return null;
  let index = 0;
  let grandCents = 0;
  let incomplete = 0;
  const cells = values => '<tr>' + values.map(value => '<td>' + docEsc(value) + '</td>').join('') + '</tr>';
  const totalRow = (label, amount) => '<tr><td colspan="7"><b>' + docEsc(label)
    + '</b></td><td><b>' + docEsc(money(amount / 100)) + '</b></td></tr>';
  const sections = estimate.sections.flatMap(section => {
    if (!Array.isArray(section?.items) || !section.items.length) return [];
    let subtotal = 0;
    let sectionIncomplete = 0;
    const rows = section.items.map(rawItem => {
      const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
      const type = normalizeEstimateItemType(item, section.name);
      const note = type === 'note';
      const correction = type === 'adjustment';
      const amount = !note && hasAmount(item, type)
        ? item.isImported && item.lineTotalSource === 'explicit_zero' ? 0 : estimateItemTotal(item)
        : null;
      const validAmount = amount !== null && Number.isSafeInteger(cents(amount)) && Number.isFinite(amount);
      if (validAmount) {
        subtotal += cents(amount);
      } else if (!note) {
        sectionIncomplete++;
      }
      return cells([
        ++index,
        item.sourceCode || item.obosn || item.code || '—',
        (item.name || 'Без наименования') + (note || correction ? ' (' + estimateItemTypeMeta(type).label + ')' : ''),
        item.unit || '—',
        note || correction ? '—' : qty(numeric(item.quantity)),
        note || correction ? '—' : money(numeric(item.priceWork)),
        note || correction ? '—' : money(numeric(item.priceMaterial)),
        note ? '—' : validAmount ? money(cents(amount) / 100) : 'Не рассчитано',
      ]);
    }).join('');
    grandCents += subtotal;
    incomplete += sectionIncomplete;
    return ['<tr><td colspan="8"><b>' + docEsc(section.name || 'Без раздела') + '</b></td></tr>'
      + rows + totalRow(sectionIncomplete ? 'Сумма рассчитанных строк раздела' : 'Итого по разделу', subtotal)];
  }).join('');
  const type = estimate.smetaType || 'Не указан';
  // This is a draft based on the displayed revision, not a normative calculation
  // or an issued document. The preview does not load a mutable company profile.
  return '<section class="local-estimate-draft document-owned-requisites" data-print-layout="local-estimate-landscape" data-company-id="'
    + source.companyId + '" data-estimate-kind="' + docEsc(type) + '">'
    + '<h2>Локальный сметный расчёт — черновик</h2>'
    + '<p><b>Объект:</b> ' + docEsc(source.projectName) + ' (№ ' + source.projectId + ')</p>'
    + '<p><b>Смета:</b> ' + docEsc(estimate.name || 'Без наименования') + ' (№ ' + source.estimateId + ')'
    + ' · версия ' + docEsc(estimate.version || '—') + ' · ревизия ' + docEsc(estimate.revision ?? '—') + '</p>'
    + '<p><b>Компания:</b> ' + docEsc(companyContext.selectedCompany.name || companyContext.selectedCompany.companyName || '№ ' + source.companyId)
    + ' · тип сметы: ' + docEsc(type) + ' · пакет: ' + docEsc(estimate.workPackage || '—')
    + ' · статус источника: ' + docEsc(estimate.status || '—') + '</p>'
    + '<p><b>Метод расчёта не подтверждён.</b> ' + methodologyNote + '</p>'
    + '<p>' + missingNote + '</p>'
    + '<table class="local-estimate-table" style="border-collapse:collapse;width:100%;table-layout:fixed"><colgroup>'
    + [6,13,30,7,9,11,11,13].map(width=>'<col style="width:'+width+'%">').join('')
    + '</colgroup><thead><tr>'
    + ['№', 'Обоснование', 'Наименование работ и ресурсов', 'Ед.', 'Кол-во', 'Цена работ (из сметы)', 'Цена материалов (из сметы)', 'Сумма по смете'].map(label => '<th>' + label + '</th>').join('')
    + '</tr></thead><tbody>' + sections
    + totalRow(incomplete ? 'Сумма рассчитанных строк' : 'Итого по исходной смете', grandCents)
    + '</tbody></table>'
    + (incomplete ? '<p><b>Не рассчитано строк: ' + incomplete + '.</b> Сумма неполная.</p>' : '')
    + '<p>Составил: ____________________ &nbsp; Проверил: ____________________</p></section>';
}
