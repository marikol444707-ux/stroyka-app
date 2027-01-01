import { roundKopecks } from '../../utils/formatMoney';
import { measureScale, normalizeUnit } from '../../utils/measureUtils';
import { createJournalIdCheck, createJournalLineLinks } from './journalLineLinks';
import { estimateSectionsOf, estimateItemTotal, isEstimateWorkItem, estimatePackage } from '../../utils/estimateUtils';
import { customerProjectRecord } from './projectSelection';

const invalid = () => { throw new Error('Не все подтверждённые работы связаны с актуальными условиями. Подрядчику нужно проверить строки и объёмы перед формированием расчёта.'); };
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;

export function customerActRows(project, estimates = [], journal = [], offers = [], previous = [], options = {}) {
  if (estimates.some(row => row.sectionsLoaded !== true || !customerProjectRecord(row, project))
      || new Set(estimates.map(estimatePackage)).size !== estimates.length) invalid();
  const lines = new Map();
  const links = createJournalLineLinks();
  const acceptId = createJournalIdCheck();
  for (const estimate of estimates) {
    for (const [sectionIndex, section] of estimateSectionsOf(estimate).entries()) {
      for (const [itemIndex, item] of (section.items || []).entries()) {
        if (!isEstimateWorkItem(item, section.name)) continue;
        const amount = Number(estimateItemTotal(item));
        const lineKey = links.add(estimate.id, sectionIndex, itemIndex, item);
        lines.set(lineKey, { description: item.name,
          estimatePosition: item.rowNumber || item.number || item.sourceRow,
          rateCode: item.sourceCode || item.obosn || item.code,
          section: section.name, unit: item.unit, planned: Number(item.quantity), amount, kind: 'sourceItems' });
      }
    }
  }
  const extra = new Map(offers.filter(row => customerProjectRecord(row, project)
    && ['Утверждено', 'Утверждено отдельной допработой'].includes(row.status)).map(row => [Number(row.id), row]));
  const grouped = new Map();
  const excludedEntries = [];
  const prior=new Set(previous);
  const priorIds = new Set();
  const currentIds = new Set();
  for (const entry of [...previous, ...journal]) {
    if (!customerProjectRecord(entry, project) || entry.status !== 'Подтверждено') continue;
    const split = options.allowQuantitySplit === true;
    const id = entry.id;
    if (split && id != null) {
      const bucket = prior.has(entry) ? priorIds : currentIds;
      if (bucket.has(Number(id))) invalid();
      bucket.add(Number(id));
    } else if (!acceptId(entry)) invalid();
    if (!positive(entry.quantity)) invalid();
    let line, key;
    if (entry.unexpectedWorkId) {
      const offer = extra.get(Number(entry.unexpectedWorkId));
      const offerPrice = Number(offer?.price ?? offer?.pricePerUnit ?? offer?.price_per_unit ?? 0);
      const offerQuantity = Number(offer?.quantity ?? offer?.deltaQuantity ?? offer?.delta_quantity ?? offer?.newRequiredQuantity ?? 0);
      const offerTotal = Number(offer?.total ?? offer?.totalPrice ?? offer?.total_price ?? (offerPrice * offerQuantity));
      if (!offer || !positive(offerPrice) || !positive(offerQuantity) || !positive(offerTotal)
          || offer.changeType === 'Исключение объёма' || offer.includedInEstimateId) invalid();
      key = `extra:${offer.id}`;
      line = { description: offer.description, unit: offer.unit, planned: offerQuantity, amount: offerTotal,
        kind: offer.changeType === 'Дополнительный объём к строке сметы' ? 'additionalVolumeItems' : 'outsideEstimateItems' };
    } else {
      key = links.resolve(entry);
      line = lines.get(key);
    }
    const hasEstimateLink = [
      entry.estimateItemKey ?? entry.estimate_item_key,
      entry.itemId ?? entry.item_id,
    ].some(value => value !== null && value !== undefined && String(value) !== '');
    if (!line && !entry.unexpectedWorkId && !hasEstimateLink) {
      excludedEntries.push(entry.id == null ? '?' : String(entry.id));
      continue;
    }
    if (!line || !positive(line.planned) || !Number.isFinite(line.amount) || line.amount <= 0) invalid();
    const unit = value => normalizeUnit(value || '') || String(value || '').trim().toLowerCase().replace(/²/g,'2').replace(/³/g,'3');
    const scale = value => measureScale(value || '').factor || 1;
    // A scaled unit (e.g. «100 м2») has a different quantity dimension.
    // Refuse a mixed-scale match rather than silently issuing 1 m2 for 100 m2.
    if (line.unit && entry.unit && (unit(line.unit)!==unit(entry.unit) || scale(line.unit)!==scale(entry.unit))) invalid();
    const row = grouped.get(key) || { ...line, quantity: 0, previous: 0 };
    row.quantity += Number(entry.quantity);
    if (prior.has(entry)) row.previous += Number(entry.quantity);
    if (row.quantity > row.planned + 1e-8) invalid();
    grouped.set(key, row);
  }
  if (excludedEntries.length && grouped.size === 0) invalid();
  const result = { sourceItems: [], additionalVolumeItems: [], outsideEstimateItems: [] };
  Object.defineProperty(result, 'excludedEntries', { value: excludedEntries, enumerable: false });
  for (const row of grouped.values()) {
    if (row.quantity === row.previous) continue;
    // A period receives the change in the cumulative rounded line amount.
    // Three equal periods of a 100 ₽ line settle to 33.33 + 33.34 + 33.33.
    const through = qty => roundKopecks(qty / row.planned * row.amount);
    result[row.kind].push({ ...(options.printReferences ? {
        estimatePosition: row.estimatePosition, rateCode: row.rateCode,
      } : {}), description: row.description, section: row.section, unit: row.unit,
      quantity: row.quantity - row.previous, pricePerUnit: row.amount / row.planned,
      total: roundKopecks(through(row.quantity) - through(row.previous)) });
  }
  return result;
}
