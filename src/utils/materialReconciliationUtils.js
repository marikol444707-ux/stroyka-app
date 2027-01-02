import { estimateImportedLineTotalRaw, estimateImportedPlanMeasure, estimateItemLooksResourceAdjustment, estimateItemMaterialSum, estimateMaterialPlanIssue, estimatePackage, estimateSectionsOf, isEstimateMaterialItem, normalizeEstimateWorkingItem } from './estimateUtils';
import { roundKopecks } from './formatMoney';
import { materialLookupText, materialNameMatchScore } from './materialMatchUtils';
import { normalizeMeasure, toNum, _normalizeUnit } from './measureUtils';
import { isActiveSupplyRequestStatus } from './supplyUtils';
import { m29DisplayUnit, packageMatches } from './materialDocumentUtils';

const nonNegativeNumber = value => {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

const roundReceiptAmount = amount => {
  if (!Number.isFinite(amount)) return 0;
  // Match the legacy writer's Python round(float, 2). toFixed preserves the
  // binary side of near-ties (.015 rounds down); exact half-cent ties use even.
  // A half-cent is binary-exact only at odd multiples of 1/8 (e.g. .125).
  const cents = amount * 100;
  if (Number.isSafeInteger(amount * 8) && cents % 1 === 0.5) {
    const lower = Math.floor(cents);
    return (lower + lower % 2) / 100;
  }
  return Number(amount.toFixed(2));
};

const materialControlEstimatesForProject = (project, activeEstimatesForProject) => {
  if (typeof activeEstimatesForProject !== 'function') return [];
  const seen = new Set();
  return ['Заказчик', 'Материалы'].flatMap(kind => activeEstimatesForProject(project, kind) || [])
    .filter(est => {
      const key = est?.id || `${est?.name || ''}|${estimatePackage(est)}|${est?.smetaType || est?.smeta_type || ''}`;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

export const buildEstimateMaterialPlanRows = ({
  project,
  activeEstimatesForProject,
  materialNameLookupKey = materialLookupText,
}) => {
  const rows = {};
  const ensure = (name, unit, sectionLabel = '') => {
    const key = materialNameLookupKey(name);
    if (!key) return null;
    if (!rows[key]) {
      rows[key] = {
        key,
        name: name || '',
        unit: normalizeMeasure(1, unit).unit || unit || '',
        sections: [],
        workRefs: [],
        planQty: 0,
        planSum: 0,
      };
    }
    if (sectionLabel && !rows[key].sections.includes(sectionLabel)) rows[key].sections.push(sectionLabel);
    return rows[key];
  };
  const activeEstimates = materialControlEstimatesForProject(project, activeEstimatesForProject);
  activeEstimates.forEach(est => estimateSectionsOf(est).forEach(s => (s.items || []).forEach(rawIt => {
    const it = normalizeEstimateWorkingItem(rawIt, s.name);
    const isAdjustment = estimateItemLooksResourceAdjustment(it, s.name);
    if (!isEstimateMaterialItem(it, s.name) && !isAdjustment) return;
    if (!isAdjustment && toNum(estimateImportedPlanMeasure(it).qty) <= 0) return;
    if (!isAdjustment && estimateMaterialPlanIssue(it, s.name)) return;
    const sectionLabel = (estimatePackage(est) !== 'Основная' ? estimatePackage(est) + ' / ' : '') + (s.name || '');
    const planMeasure = estimateImportedPlanMeasure(it);
    const r = ensure(it.name, planMeasure.unit || it.unit, sectionLabel);
    if (!r) return;
    if (it.parentWorkName && !r.workRefs.includes(it.parentWorkName)) r.workRefs.push(it.parentWorkName);
    r.planQty += toNum(planMeasure.qty);
    r.planSum += roundKopecks(isAdjustment ? estimateImportedLineTotalRaw(it) : estimateItemMaterialSum(it));
  })));
  return Object.values(rows).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
};

export const buildMaterialAliasCandidates = ({
  project,
  row,
  estimateMaterialPlanRows,
  materialNameLookupKey = materialLookupText,
}) => {
  if (!project) return [];
  const sourceText = materialNameLookupKey([row?.name, ...(row?.aliases || [])].join(' '));
  const tokens = sourceText.split(' ').filter(t => t.length > 2);
  return estimateMaterialPlanRows(project)
    .filter(r => materialNameLookupKey(r.name) !== materialNameLookupKey(row?.name))
    .map(r => {
      const text = materialNameLookupKey(r.name + ' ' + (r.sections || []).join(' '));
      let score = 0;
      tokens.forEach(t => { if (text.includes(t)) score += 8; });
      if (row?.unit && r.unit && _normalizeUnit(row.unit) === _normalizeUnit(r.unit)) score += 5;
      if (text.includes(sourceText) || sourceText.includes(text)) score += 20;
      score = Math.max(score, Math.round(materialNameMatchScore(sourceText, text) * 100));
      return { ...r, score };
    })
    .filter(r => r.score > 0)
    .sort((a, b) => (b.score - a.score) || (b.planQty - a.planQty) || a.name.localeCompare(b.name, 'ru'))
    .slice(0, 4);
};

export const buildMaterialPlanningReviewIssues = (row = {}) => {
  const issues = [];
  const invalidPlanCount = Number(row.invalidPlanCount ?? row.invalidPlanDetails?.length ?? 0);
  if (invalidPlanCount > 0) {
    issues.push({
      code: 'invalid_estimate_rows',
      label: 'Некорректные строки сметы: ' + invalidPlanCount,
      count: invalidPlanCount,
    });
  }
  if (row.unitMismatch) {
    issues.push({ code: 'unit_mismatch', label: 'Конфликт единиц измерения' });
  }
  if ((row.aliases || []).length > 0 && !(row.aliasIds || []).length) {
    issues.push({ code: 'unconfirmed_alias', label: 'Наименование не подтверждено алиасом' });
  }
  if (row.deliveryReview) {
    issues.push({code: 'delivery_needs_review', label: 'Сверьте объём заявки, отгрузки и приёмки'});
  }
  (row.supplyAllocationIssues || []).forEach(issue => {
    issues.push({
      code: issue.code || 'supply_allocation_needs_review',
      label: 'Перенос открытого остатка заявки требует проверки',
      detail: issue.reasonCode || '',
    });
  });
  return issues;
};

export const buildMaterialReconciliationRows = ({
  project,
  workPackage = '',
  invoices = [],
  supplyDeliveries = [],
  supplyHistory = [],
  warehouseMovements = [],
  materialTransfers = [],
  workJournal = [],
  useWarehouseWriteoffs = false,
  history = [],
  materials = [],
  supplyRequests = [],
  activeEstimatesForProject,
  canonicalMaterialMeta,
  warehouseInvoiceItems,
  isSupplyDeliveryInvoice,
  estimateWorkNormRequirementRows,
  parseSupplyItems,
  materialNameLookupKey = materialLookupText,
}) => {
  const projectName = project?.projectName || project?.name || '';
  const keyOf = materialNameLookupKey;
  // Legacy responses may omit IDs. A supplied identity takes precedence over
  // a same-name match, including while cached rows change with the active site.
  const ownerCompany = project?.companyId ?? project?.company_id;
  const ownerProject = project?.projectId ?? project?.project_id ?? project?.id;
  const compatible = (value, owner) => value == null || owner == null || String(value) === String(owner);
  const sameCompany = row => compatible(row.companyId, ownerCompany) && compatible(row.company_id, ownerCompany);
  const sameOwner = row => sameCompany(row) && compatible(row.projectId, ownerProject)
    && compatible(row.project_id, ownerProject);
  const locationName = value => String(value || '').trim();
  const sameProject = row => locationName(row.project) === locationName(projectName) && sameOwner(row);
  const siteHistory = (history || []).filter(sameProject);
  const siteTransfers = (materialTransfers || []).filter(t => t.projectName === projectName && sameOwner(t));
  // Роли без доступа к ЖПР видят уже проведённые списания в истории склада.
  // Источники взаимоисключающие, иначе одно списание попадёт в итог дважды.
  const siteJournal = useWarehouseWriteoffs
    ? siteHistory.filter(h => ['расход (работа мастера)', 'расход (норма приёмки)', 'корректировка расхода по работе'].includes(h.type)).map(h => ({
        // При корректировке issuedBy — автор правки, issuedTo — исполнитель.
        masterName: h.issuedTo || h.issued_to || h.issuedBy || h.issued_by,
        workPackage: h.workPackage || h.work_package,
        materialsUsed: [{ name: h.material, quantity: h.quantity, unit: h.unit }],
      }))
    : (workJournal || []).filter(sameProject);
  // Procurement project is not proof of the physical receipt warehouse.
  // Main warehouse stock reaches an object only through a movement/issue.
  const receivedAtMain = row => (row.deliveryWarehouseTarget ?? row.delivery_warehouse_target) === 'main';
  const mainInvoice = inv => (inv.warehouseTarget ?? inv.warehouse_target) === 'main'
    || locationName(inv.location) === 'Основной склад';
  const siteInvoices = (invoices || []).filter(inv => sameOwner(inv)
    && (inv.project || inv.location) === projectName
    && (projectName === 'Основной склад' || !mainInvoice(inv)));
  const invoiceById = new Map((invoices || [])
    .filter(inv => sameOwner(inv) && inv?.id != null)
    .map(inv => [String(inv.id), inv]));
  const sourceTransferReference = (transfer) => {
    const invoice = invoiceById.get(String(transfer?.invoiceId ?? transfer?.invoice_id ?? ''));
    const rawLineIndex = transfer?.invoiceLineIndex ?? transfer?.invoice_line_index;
    const lineIndex = Number(rawLineIndex);
    const hasLineIndex = Number.isSafeInteger(lineIndex) && lineIndex >= 0;
    if (!invoice || !hasLineIndex) return { value: 0, invoiceId: null, lineIndex: null, quantity: 0 };
    const items = typeof warehouseInvoiceItems === 'function'
      ? warehouseInvoiceItems(invoice).items
      : (Array.isArray(invoice.items) ? invoice.items : []);
    if (!Array.isArray(items) || !items.length) return { value: 0, invoiceId: invoice.id, lineIndex, quantity: 0 };
    // The API may hide package-restricted lines, so array position is not the
    // persisted identity. An explicit source line must match its saved index.
    const item = items.find(candidate => Number(candidate?.invoiceLineIndex ?? candidate?.invoice_line_index) === lineIndex);
    if (!item) return { value: 0, invoiceId: invoice.id, lineIndex, quantity: 0 };
    if (keyOf(item.name || item.materialName || '') !== keyOf(transfer.materialName || '')
      || (transfer.unit && item.unit && materialUnit(item.unit) !== materialUnit(transfer.unit))
      || (transfer.workPackage && item.workPackage && sourcePackageOf(item, invoice) !== sourcePackageOf({}, transfer))) {
      return { value: 0, invoiceId: invoice.id, lineIndex, quantity: 0 };
    }
    const total = nonNegativeNumber(item.total);
    const unitPrice = nonNegativeNumber(item.price ?? item.pricePerUnit ?? item.price_per_unit);
    const documentQuantity = nonNegativeNumber(item.documentQuantity ?? item.document_quantity ?? item.quantity);
    // Discrepancy processing can lower quantity while keeping document total.
    // Prefer the stored unit price; only derive it from the document quantity.
    const price = unitPrice !== null ? unitPrice
      : documentQuantity > 0 && total !== null ? total / documentQuantity : null;
    const transferQuantity = nonNegativeNumber(transfer.quantity);
    return {
      value: price !== null && transferQuantity !== null ? roundKopecks(price * transferQuantity) : 0,
      invoiceId: invoice.id,
      lineIndex,
      quantity: transferQuantity || 0,
    };
  };
  const rows = {};
  const rowsByMaterialKey = {};
  const holderUserId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const holderIdsByName = new Map();
  const rememberHolder = (id, name) => {
    const userId = holderUserId(id);
    const key = String(name || '').trim().toLowerCase();
    if (!userId || !key) return;
    if (!holderIdsByName.has(key)) holderIdsByName.set(key, new Set());
    holderIdsByName.get(key).add(userId);
  };
  const returnHolderId = row => (row.sourceType || row.source_type) === 'material_return_user'
    ? (row.sourceId ?? row.source_id ?? 0) : null;
  // Index names before adding quantities, so a name-only historical record can
  // join an account only when all known project records identify it uniquely.
  siteTransfers
    .forEach(t => rememberHolder(t.toUserId ?? t.to_user_id, t.toPerson || t.to_person));
  siteJournal
    .forEach(w => rememberHolder(w.masterId ?? w.master_id, w.masterName || w.master_name));
  siteHistory.filter(h => h.type === 'возврат от мастера')
    .forEach(h => rememberHolder(returnHolderId(h), h.issuedBy || h.issued_by));
  const requiredPackage = String(workPackage || '').trim();
  const sourcePackageMatches = (value) => !requiredPackage || String(value || '').trim() === requiredPackage;
  const sourcePackageOf = (item = {}, parent = {}) => item.workPackage || item.work_package || parent.workPackage || parent.work_package || '';
  // Canonicalize aliases before comparing prices or accumulating quantities.
  // normalizeMeasure handles conversion; _normalizeUnit folds equivalent spellings
  // such as «м2»/«м²» into one key.
  const materialUnit = (unit) => _normalizeUnit(normalizeMeasure(1, unit).unit || unit || '');
  const returnedByInvoiceLine = new Map();
  siteHistory.filter(h => h.type === 'возврат от мастера').forEach(h => {
    const invoiceId = h.sourceInvoiceId ?? h.source_invoice_id;
    const lineIndex = Number(h.sourceInvoiceLineIndex ?? h.source_invoice_line_index);
    if (invoiceId == null || !Number.isSafeInteger(lineIndex) || lineIndex < 0) return;
    const key = `${invoiceId}:${lineIndex}`;
    const qty = nonNegativeNumber(h.quantity);
    if (qty !== null) returnedByInvoiceLine.set(key, (returnedByInvoiceLine.get(key) || 0) + qty);
  });
  const materialQty = (qty, unit) => {
    const norm = normalizeMeasure(qty, unit);
    return { qty: norm.qty, unit: materialUnit(norm.unit || unit || '') };
  };
  const packageKeyPart = (pkg = '') => {
    const clean = String(pkg || '').trim();
    return requiredPackage ? '' : (clean ? '|' + clean.toLowerCase() : '|__no_package__');
  };
  const exactMatchedRow = (materialKey, sourcePackage = '') => {
    const cleanPackage = String(sourcePackage || '').trim();
    const candidates = (rowsByMaterialKey[materialKey] || []).filter(row => {
      if (requiredPackage || !cleanPackage) return true;
      const rowPackage = String(row.workPackage || '').trim();
      return !rowPackage || rowPackage === cleanPackage;
    });
    return candidates.length === 1 ? candidates[0] : null;
  };
  const ensure = (name, unit, sourcePackage = '') => {
    const rawName = name || '';
    const meta = canonicalMaterialMeta(project, rawName, unit);
    const baseKey = keyOf(meta.name);
    if (!baseKey) return null;
    const cleanPackage = String(sourcePackage || '').trim();
    const key = baseKey + packageKeyPart(cleanPackage);
    const cleanUnit = materialUnit(meta.unit || unit);
    let row = rows[key] || exactMatchedRow(baseKey, cleanPackage);
    if (!row) {
      row = {
        key,
        materialKey: baseKey,
        name: meta.name || '',
        unit: cleanUnit,
        workPackage: cleanPackage,
        sections: [],
        workRefs: [],
        aliases: [],
        aliasIds: [],
        holders: {},
        invoiceDetails: [],
        supplyDetails: [],
        movementDetails: [],
        planDetails: [],
        invalidPlanDetails: [],
        normDetails: [],
        normSections: [],
        normWorks: [],
        normSources: [],
        planQty: 0,
        normPlanQty: 0,
        planSum: 0,
        invoiceReceived: 0,
        supplyReceived: 0,
        received: 0,
        receivedSum: 0,
        movedIn: 0,
        movedOut: 0,
        directWriteoff: 0,
        issuedFromMain: 0,
        issued: 0,
        issuedSigned: 0,
        issuedPending: 0,
        returnedFromMasters: 0,
        used: 0,
        stock: 0,
        stockPrice: 0,
        stockPriceUnit: '',
        stockByUnit: {},
        usedByUnit: {},
        // Split accepted write-offs so personal/direct material remains valued
        // when the same line also consumed a warehouse source.
        personalUsedByUnit: {},
        // Keep explicit warehouse quantities separate from legacy journal
        // rows that predate personalQuantity/warehouseSources.
        warehouseUsedByUnit: {},
        // Version-2 journal rows may carry warehouseQuantity without a
        // warehouseSources array. Keep that confirmed warehouse part separate
        // so a missing source bucket does not erase its stock valuation.
        confirmedWarehouseUsedByUnit: {},
        legacyUsedByUnit: {},
        directWriteoffByUnit: {},
        sourceUnitValues: {},
        // Exact warehouse consumption prices must not be averaged with
        // incoming movement/transfer valuations of the consuming package.
        warehouseWriteoffSourceValues: {},
        // Material-row IDs let the summary identify a source already valued by
        // an invoice/movement when a later work-package write-off references it.
        stockSourceIds: {},
        movementValueIn: 0,
        movementValueOut: 0,
        transferValue: 0,
        transferSources: {},
        requested: 0,
        inTransit: 0,
        unitMismatch: false,
        supplyAllocationIssues: [],
        unitSources: {},
      };
      rows[key] = row;
      if (!rowsByMaterialKey[baseKey]) rowsByMaterialKey[baseKey] = [];
      rowsByMaterialKey[baseKey].push(row);
    }
    if (cleanPackage && !row.workPackage) row.workPackage = cleanPackage;
    if (rawName && keyOf(rawName) !== baseKey && !row.aliases.includes(rawName)) row.aliases.push(rawName);
    if (meta.alias?.id && !row.aliasIds.includes(meta.alias.id)) row.aliasIds.push(meta.alias.id);
    if (cleanUnit && row.unit && row.unit !== cleanUnit) row.unitMismatch = true;
    [unit, meta.unit, cleanUnit].forEach(value => {
      const normalized = _normalizeUnit(normalizeMeasure(1, value).unit || value || '');
      if (normalized) row.unitSources[normalized] = true;
    });
    if (!row.unit && cleanUnit) row.unit = cleanUnit;
    return row;
  };
  const addQty = (row, field, qty, unit) => {
    if (!row) return;
    const converted = materialQty(qty, unit || row.unit);
    if (converted.unit && row.unit && converted.unit !== row.unit) row.unitMismatch = true;
    if (!row.unit && converted.unit) row.unit = converted.unit;
    row[field] += converted.qty;
  };
  const addSourceValue = (row, qty, unit, value, sourceId = null, target = 'sourceUnitValues') => {
    if (!row || !Number.isFinite(Number(value)) || Number(value) <= 0) return;
    const sourceUnit = materialUnit(unit || row.unit);
    const normalizedQty = materialQty(qty, unit || row.unit).qty;
    if (!sourceUnit || normalizedQty <= 0) return;
    const values = row[target] || (row[target] = {});
    const source = values[sourceUnit] || {quantity: 0, value: 0};
    source.quantity += normalizedQty;
    source.value += Number(value);
    if (sourceId !== null && sourceId !== undefined && String(sourceId).trim() !== '') {
      const key = String(sourceId);
      source.sourceIds = source.sourceIds || {};
      source.sourceIds[key] = (source.sourceIds[key] || 0) + Number(value);
    }
    values[sourceUnit] = source;
  };

  const addHolderQty = (row, person, role, field, qty, unit, personId, transfer) => {
    if (!row) return;
    const name = (person || 'Без ответственного').trim();
    const nameKey = name.toLowerCase();
    const candidates = holderIdsByName.get(nameKey);
    const userId = holderUserId(personId) || (personId == null && candidates?.size === 1 ? [...candidates][0] : null);
    const key = userId ? 'user:' + userId : 'name:' + nameKey;
    const converted = materialQty(qty, unit || row.unit);
    if (converted.unit && row.unit && converted.unit !== row.unit) row.unitMismatch = true;
    if (!row.unit && converted.unit) row.unit = converted.unit;
    if (!row.holders[key]) row.holders[key] = { name, userId, role: role || '', unit: row.unit || converted.unit || unit || '', issued: 0, pending: 0, used: 0, returned: 0, transfers: [] };
    row.holders[key][field] += converted.qty;
    if (transfer) row.holders[key].transfers.push(transfer);
  };

  const activeEstimates = materialControlEstimatesForProject(project, activeEstimatesForProject);
  activeEstimates
    .filter(est => packageMatches(estimatePackage(est), workPackage))
    .forEach(est => estimateSectionsOf(est).forEach((s, sectionIndex) => (s.items || []).forEach((rawIt, itemIndex) => {
      const it = normalizeEstimateWorkingItem(rawIt, s.name);
      const isAdjustment = estimateItemLooksResourceAdjustment(it, s.name);
      if (!isEstimateMaterialItem(it, s.name) && !isAdjustment) return;
      if (!isAdjustment && toNum(estimateImportedPlanMeasure(it).qty) <= 0) return;
      const r = ensure(it.name, it.unit, estimatePackage(est));
      if (!r) return;
      const planMeasure = estimateImportedPlanMeasure(it);
      const converted = materialQty(planMeasure.qty, planMeasure.unit || it.unit || r.unit);
      const planSum = roundKopecks(isAdjustment ? estimateImportedLineTotalRaw(it) : estimateItemMaterialSum(it));
      const sectionLabel = (estimatePackage(est) !== 'Основная' ? estimatePackage(est) + ' / ' : '') + (s.name || '');
      if (sectionLabel && !r.sections.includes(sectionLabel)) r.sections.push(sectionLabel);
      if (it.parentWorkName && !r.workRefs.includes(it.parentWorkName)) r.workRefs.push(it.parentWorkName);
      const planIssue = isAdjustment ? '' : estimateMaterialPlanIssue(it, s.name);
      const sourceQty = Number(it.quantity || 0);
      const sourceUnit = it.unit || '';
      const hasRawQty = it.rawQuantity !== undefined && it.rawQuantity !== null && it.rawQuantity !== '';
      const traceSourceQty = hasRawQty ? Number(it.rawQuantity || 0) : sourceQty;
      const traceSourceUnit = it.rawUnit || sourceUnit;
      const normalizedUnit = converted.unit || it.unit || r.unit;
      const trace = {
        sourceType: isAdjustment ? 'estimate_adjustment' : 'estimate_material',
        sourceQty,
        sourceUnit,
        normalizedQty: converted.qty,
        normalizedUnit,
        normalizationFactor: Number(planMeasure.factor || 1),
        conversionApplied: Number(planMeasure.factor || 1) !== 1
          || Math.abs(converted.qty - traceSourceQty) > 0.000001
          || _normalizeUnit(normalizedUnit) !== _normalizeUnit(traceSourceUnit),
      };
      if (planIssue) {
        r.invalidPlanDetails.push({
          ...trace,
          includedInProcurement: false,
          estimateId: est.id,
          estimateName: est.name || '',
          packageName: estimatePackage(est),
          sectionIndex,
          itemIndex,
          sectionName: s.name || '',
          materialName: it.name || '',
          workName: it.parentWorkName || '',
          qty: converted.qty,
          unit: converted.unit || it.unit || r.unit,
          rawQty: it.rawQuantity,
          rawUnit: it.rawUnit,
          sum: planSum,
          reason: planIssue,
        });
        return;
      }
      addQty(r, 'planQty', planMeasure.qty, planMeasure.unit || it.unit);
      r.planSum += planSum;
      r.planDetails.push({
        ...trace,
        includedInProcurement: true,
        estimateId: est.id,
        estimateName: est.name || '',
        packageName: estimatePackage(est),
        sectionIndex,
        itemIndex,
        sectionName: s.name || '',
        materialName: it.name || '',
        workName: it.parentWorkName || '',
        qty: converted.qty,
        unit: converted.unit || it.unit || r.unit,
        rawQty: it.rawQuantity,
        rawUnit: it.rawUnit,
        sum: planSum,
      });
    })));

  siteInvoices.filter(inv => {
    const invoiceStatus = String(inv.status || '').trim().toLowerCase();
    if (invoiceStatus === 'аннулирована' || invoiceStatus === 'аннулирован') return false;
    return !isSupplyDeliveryInvoice(inv);
  }).forEach(inv => {
    warehouseInvoiceItems(inv).items.filter(it => sourcePackageMatches(sourcePackageOf(it, inv))).forEach(it => {
      const itemPackage = sourcePackageOf(it, inv);
      const r = ensure(it.name, it.unit, itemPackage);
      if (!r) return;
      const qty = Number(it.quantity || 0);
      const price = Number(it.price || 0);
      const converted = materialQty(qty, it.unit || r.unit);
      addQty(r, 'invoiceReceived', qty, it.unit);
      addQty(r, 'received', qty, it.unit);
      const total = Number(it.total || qty * price || 0);
      r.receivedSum += roundKopecks(total);
      r.invoiceDetails.push({
        id: inv.id,
        number: inv.number || '',
        date: inv.date || '',
        supplierName: inv.supplierName || '',
        qty: converted.qty,
        unit: converted.unit || it.unit || r.unit,
        sourceUnit: it.unit || '',
        sourceQty: qty,
        total,
        workPackage: itemPackage,
      });
    });
  });

  // A partial dispatch changes the status of the whole order, including
  // untouched lines. Match batches only within their own request and material.
  const deliveries = (supplyDeliveries || []).filter(d => sameProject(d) && sourcePackageMatches(sourcePackageOf({}, d)));
  const batches = new Map();
  const batchKey = (requestId, row) => JSON.stringify([String(requestId), row.key]);
  const trackBatch = (d, row, qty, field) => {
    const requestId = d.requestId ?? d.request_id;
    if (!row || !requestId) return;
    const key = batchKey(requestId, row);
    const totals = batches.get(key) || {accepted: 0, transit: 0};
    totals[field] += qty;
    batches.set(key, totals);
  };

  const acceptedDeliveryKeys = new Set();
  const deliveryKey = (row, pkg = '') => (row?.key || '') + '|' + String(pkg || '').trim();
  const receiptDeliveryId = invoice => {
    const sourceId = invoice.sourceType === 'supply_delivery' ? invoice.sourceId : null;
    if (invoice.supplyDeliveryId && sourceId && String(invoice.supplyDeliveryId) !== String(sourceId)) return null;
    return invoice.supplyDeliveryId || sourceId;
  };
  const linkedReceipts = siteInvoices.filter(invoice => (
    receiptDeliveryId(invoice)
    && !['аннулирована', 'аннулирован'].includes(String(invoice.status || '').trim().toLowerCase())
  ));
  const acceptedDeliveryTotal = (delivery, qty) => {
    if (qty === 0) return 0;
    const receipts = linkedReceipts.filter(invoice => (
      String(receiptDeliveryId(invoice)) === String(delivery.id)
      && (invoice.companyId == null || delivery.companyId == null || String(invoice.companyId) === String(delivery.companyId))
      && (invoice.companyId == null || project?.companyId == null || String(invoice.companyId) === String(project.companyId))
    ));
    if (receipts.length === 1) {
      const invoice = receipts[0];
      // Only the saved receipt line is amount evidence. Reconstructing an empty
      // invoice from today's stock or name/date history would invent a receipt.
      const items = Array.isArray(invoice.items) ? invoice.items : [];
      if (items.length === 1) {
        const item = items[0];
        const itemQty = nonNegativeNumber(item.quantity);
        const savedQty = materialQty(itemQty, item.unit);
        const receivedQty = materialQty(qty, delivery.unit);
        const sameLine = itemQty !== null
          && String(item.name || '').trim() === String(delivery.materialName || '').trim()
          && savedQty.unit === receivedQty.unit
          && Math.abs(savedQty.qty - receivedQty.qty) < 0.000001
          && sourcePackageOf(item, invoice) === sourcePackageOf({}, delivery)
          && (item.deliveryId == null || String(item.deliveryId) === String(delivery.id));
        const amount = nonNegativeNumber(item.total);
        if (sameLine && amount !== null) return amount;
      }
    }
    // totalPrice is the SHIPPED line total, not the accepted amount. The receipt
    // writer uses accepted quantity * saved unit price (gross, no extra VAT).
    const price = nonNegativeNumber(delivery.pricePerUnit);
    const amount = qty * (price ?? 0);
    return roundReceiptAmount(amount);
  };
  deliveries
    .filter(d => ['Принято', 'Проблема'].includes(d.status || '') && nonNegativeNumber(d.receivedQuantity) !== null)
    .forEach(d => {
      const deliveryPackage = sourcePackageOf({}, d);
      const r = ensure(d.materialName, d.unit, deliveryPackage);
      if (!r) return;
      const qty = nonNegativeNumber(d.receivedQuantity);
      const converted = materialQty(qty, d.unit || r.unit);
      trackBatch(d, r, converted.qty, 'accepted');
      // A receipt at the main warehouse closes its request batch, but must
      // not be counted again as a physical object receipt or legacy history.
      acceptedDeliveryKeys.add(deliveryKey(r, deliveryPackage));
      if (projectName !== 'Основной склад' && receivedAtMain(d)) return;
      addQty(r, 'supplyReceived', qty, d.unit);
      addQty(r, 'received', qty, d.unit);
      const total = acceptedDeliveryTotal(d, qty);
      r.receivedSum += roundKopecks(total);
      r.supplyDetails.push({
        id: d.id,
        requestId: d.requestId,
        status: d.status || '',
        supplierName: d.supplierName || '',
        qty: converted.qty,
        unit: converted.unit || d.unit || r.unit,
        total,
        date: d.receivedAt || d.deliveryDate || d.plannedDate || '',
        workPackage: deliveryPackage,
      });
    });
  (supplyHistory || [])
    .filter(h => sameProject(h) && sourcePackageMatches(sourcePackageOf({}, h)) && ['Доставлено', 'Поставлено', 'Принято'].includes(h.status || ''))
    .forEach(h => {
      const qty = nonNegativeNumber(h.quantity);
      if (qty === null || (projectName !== 'Основной склад' && receivedAtMain(h))) return;
      const historyPackage = sourcePackageOf({}, h);
      const r = ensure(h.materialName, h.unit, historyPackage);
      if (!r || acceptedDeliveryKeys.has(deliveryKey(r, historyPackage))) return;
      const converted = materialQty(qty, h.unit || r.unit);
      addQty(r, 'supplyReceived', qty, h.unit);
      addQty(r, 'received', qty, h.unit);
      const total = qty === 0 ? 0 : (nonNegativeNumber(h.totalPrice) ?? qty * (nonNegativeNumber(h.pricePerUnit) ?? 0));
      r.receivedSum += roundKopecks(total);
      r.supplyDetails.push({
        id: h.id,
        status: h.status || '',
        supplierName: h.supplierName || '',
        qty: converted.qty,
        unit: converted.unit || h.unit || r.unit,
        total,
        date: h.date || h.createdAt || '',
        workPackage: historyPackage,
      });
    });

  (warehouseMovements || []).filter(sameCompany).forEach(m => {
    const movementPackage = sourcePackageOf({}, m);
    if (!sourcePackageMatches(movementPackage)) return;
    const qty = Number(m.quantity || 0);
    const toLocation = locationName(m.toLocation || m.to_location);
    const fromLocation = locationName(m.fromLocation || m.from_location);
    if (toLocation === locationName(projectName) && compatible(m.toProjectId ?? m.to_project_id, ownerProject)) {
      const r = ensure(m.materialName, m.unit, movementPackage);
      addQty(r, 'movedIn', qty, m.unit);
      if (r) {
        const total = Number(m.total ?? 0);
        const unitPrice = Number(m.pricePerUnit ?? m.price_per_unit ?? 0);
        const value = Number.isFinite(total) && total > 0 ? total : qty * unitPrice;
        r.movementValueIn += Number.isFinite(value) ? value : 0;
        addSourceValue(r, qty, m.unit, value);
      }
      const converted = materialQty(qty, m.unit || r?.unit);
      if (r) r.movementDetails.push({ id: m.id, type: 'in', from: fromLocation, to: toLocation, qty: converted.qty, unit: converted.unit || m.unit || r.unit, date: m.date || m.createdAt || '', workPackage: movementPackage });
    }
    if (fromLocation === locationName(projectName) && compatible(m.fromProjectId ?? m.from_project_id, ownerProject)) {
      const r = ensure(m.materialName, m.unit, movementPackage);
      addQty(r, 'movedOut', qty, m.unit);
      if (r) {
        const total = Number(m.total ?? 0);
        const unitPrice = Number(m.pricePerUnit ?? m.price_per_unit ?? 0);
        const value = Number.isFinite(total) && total > 0 ? total : qty * unitPrice;
        r.movementValueOut += Number.isFinite(value) ? value : 0;
      }
      const converted = materialQty(qty, m.unit || r?.unit);
      if (r) r.movementDetails.push({ id: m.id, type: 'out', from: fromLocation, to: toLocation, qty: converted.qty, unit: converted.unit || m.unit || r.unit, date: m.date || m.createdAt || '', workPackage: movementPackage });
    }
  });
  siteTransfers.filter(t => (t.status || 'Активна') !== 'Аннулирована' && sourcePackageMatches(t.workPackage || t.work_package)).forEach(t => {
    const transferPackage = t.workPackage || t.work_package || '';
    const r = ensure(t.materialName, t.unit, transferPackage);
    if ((t.fromLocation || '') === 'Основной склад') addQty(r, 'issuedFromMain', t.quantity, t.unit);
    addQty(r, 'issued', t.quantity, t.unit);
    if (r) {
      const source = sourceTransferReference(t);
      r.transferValue += source.value;
      addSourceValue(r, t.quantity, t.unit, source.value);
      if (source.invoiceId != null && source.lineIndex != null && source.value > 0) {
        const sourceKey = `${source.invoiceId}:${source.lineIndex}`;
        const grouped = r.transferSources[sourceKey] || { quantity: 0, value: 0, returned: returnedByInvoiceLine.get(sourceKey) || 0 };
        grouped.quantity += source.quantity;
        grouped.value += source.value;
        r.transferSources[sourceKey] = grouped;
      }
    }
    if (t.signed) addQty(r, 'issuedSigned', t.quantity, t.unit);
    else addQty(r, 'issuedPending', t.quantity, t.unit);
    addHolderQty(r, t.toPerson || t.to_person, t.toPersonRole, t.signed ? 'issued' : 'pending', t.quantity, t.unit, t.toUserId ?? t.to_user_id, t);
  });
  siteJournal.filter(w => !['Отклонено', 'Аннулировано', 'Удалено', 'Отменено'].includes(w.status || '') && sourcePackageMatches(w.workPackage || w.work_package)).forEach(w => {
    let mats = w.materialsUsed !== undefined ? w.materialsUsed : w.materials_used;
    if (typeof mats === 'string') {
      try { mats = JSON.parse(mats); } catch (_) { mats = []; }
    }
    if (!Array.isArray(mats)) return;
    mats.forEach(m => {
      const writeoffPackage = m.workPackage || m.work_package || w.workPackage || w.work_package || '';
      const r = ensure(m.name, m.unit, writeoffPackage);
      addQty(r, 'used', m.quantity, m.unit);
      const usedUnit = materialUnit(m.unit || r?.unit);
      if (r && usedUnit) {
        r.usedByUnit[usedUnit] = (r.usedByUnit[usedUnit] || 0) + materialQty(m.quantity, m.unit || r.unit).qty;
        const personalQuantity = nonNegativeNumber(m.personalQuantity);
        if (personalQuantity !== null && personalQuantity > 0) {
          r.personalUsedByUnit[usedUnit] = (r.personalUsedByUnit[usedUnit] || 0)
            + materialQty(personalQuantity, m.unit || r.unit).qty;
        }
        const hasWarehouseSource = Array.isArray(m.warehouseSources) && m.warehouseSources.length > 0;
        const warehouseQuantity = nonNegativeNumber(m.warehouseQuantity);
        if (!hasWarehouseSource && warehouseQuantity !== null && warehouseQuantity > 0) {
          // Version-2 records confirm only the warehouse part explicitly
          // persisted by the write-off. Cap it by the line quantity so a
          // shortage cannot turn into confirmed material consumption.
          const lineQuantity = Math.max(0, materialQty(m.quantity, m.unit || r.unit).qty);
          const confirmedWarehouse = Math.min(
            lineQuantity || warehouseQuantity,
            materialQty(warehouseQuantity, m.unit || r.unit).qty,
          );
          r.confirmedWarehouseUsedByUnit[usedUnit] = (r.confirmedWarehouseUsedByUnit[usedUnit] || 0)
            + confirmedWarehouse;
        }
        if (personalQuantity === null && warehouseQuantity === null && !hasWarehouseSource) {
          // Legacy journal rows have no source split. They remain independently
          // valued and must not be swallowed by a newer sourced row.
          r.legacyUsedByUnit[usedUnit] = (r.legacyUsedByUnit[usedUnit] || 0)
            + materialQty(m.quantity, m.unit || r.unit).qty;
        }
      }
      // Acceptance stores the exact object-stock source and price in the
      // journal row. Keep that valuation with the write-off package so a
      // source stock row and the work package may be reconciled separately.
      (Array.isArray(m.warehouseSources) ? m.warehouseSources : []).forEach(source => {
        const sourceQty = nonNegativeNumber(source?.quantity);
        const sourcePrice = nonNegativeNumber(source?.price ?? source?.unitPrice ?? source?.pricePerUnit);
        if (sourceQty === null || sourcePrice === null || sourceQty <= 0 || sourcePrice <= 0) return;
        const sourceUnit = materialUnit(source?.unit || m.unit || r?.unit);
        if (r && sourceUnit) {
          r.warehouseUsedByUnit[sourceUnit] = (r.warehouseUsedByUnit[sourceUnit] || 0)
            + materialQty(sourceQty, source?.unit || m.unit || r.unit).qty;
        }
        addSourceValue(r, sourceQty, source?.unit || m.unit, sourceQty * sourcePrice, source?.id, 'warehouseWriteoffSourceValues');
      });
      addHolderQty(r, w.masterName || w.master_name || 'Без ответственного', '', 'used', m.quantity, m.unit, w.masterId ?? w.master_id);
    });
  });
  siteHistory
    .filter(h => h.type === 'возврат от мастера' && sourcePackageMatches(h.workPackage || h.work_package))
    .forEach(h => {
      const returnPackage = h.workPackage || h.work_package || '';
      const r = ensure(h.material, h.unit || '', returnPackage);
      if (!r) return;
      const unit = h.unit || r.unit;
      if (r.unit && materialUnit(unit) !== r.unit) {
        r.unitMismatch = true;
        return;
      }
      addQty(r, 'returnedFromMasters', h.quantity, unit);
      addHolderQty(r, h.issuedBy || h.issued_by || 'Без ответственного', '', 'returned', h.quantity, unit, returnHolderId(h));
    });
  const reversedWriteoffs = new Set(siteHistory
    .filter(h => (h.sourceType || h.source_type) === 'project_writeoff_reversal' && (h.sourceId ?? h.source_id) != null)
    .map(h => String(h.sourceId ?? h.source_id)));
  siteHistory.filter(h => (h.sourceType || h.source_type) === 'project_writeoff' && !reversedWriteoffs.has(String(h.id))
      && sourcePackageMatches(sourcePackageOf({},h))).forEach(h=>{
    const r=ensure(h.material,h.unit,sourcePackageOf({},h));
    addQty(r,'directWriteoff',h.quantity,h.unit);
    addQty(r,'used',h.quantity,h.unit);
    const usedUnit = materialUnit(h.unit || r?.unit);
    if (r && usedUnit) {
      const quantity = materialQty(h.quantity, h.unit || r.unit).qty;
      r.usedByUnit[usedUnit] = (r.usedByUnit[usedUnit] || 0) + quantity;
      r.directWriteoffByUnit[usedUnit] = (r.directWriteoffByUnit[usedUnit] || 0) + quantity;
    }
  });
  (materials || []).filter(m => sameProject(m) && sourcePackageMatches(sourcePackageOf({}, m))).forEach(m => {
    const stockPackage = sourcePackageOf({}, m);
    const r = ensure(m.name, m.unit, stockPackage);
    if (r) {
      addQty(r, 'stock', m.quantity, m.unit);
      const stockId = m.id ?? m.materialId ?? m.material_id;
      if (stockId !== null && stockId !== undefined && String(stockId).trim() !== '') {
        r.stockSourceIds[String(stockId)] = true;
      }
      const stockUnit = materialUnit(m.unit || r.unit);
      const stockQty = materialQty(m.quantity, m.unit || r.unit).qty;
      if (stockUnit && stockQty > 0) r.stockByUnit[stockUnit] = (r.stockByUnit[stockUnit] || 0) + stockQty;
      if (!r.stockPrice && Number(m.price || 0) > 0) {
        r.stockPrice = Number(m.price);
        r.stockPriceUnit = stockUnit;
      }
    }
  });

  deliveries.filter(d => d.status === 'В пути').forEach(d => {
    const r = ensure(d.materialName, d.unit, sourcePackageOf({}, d));
    const qty = nonNegativeNumber(d.shippedQuantity ?? d.plannedQuantity);
    if (!r) return;
    if (qty === null) {
      r.deliveryReview = true;
      return;
    }
    addQty(r, 'inTransit', qty, d.unit);
    trackBatch(d, r, materialQty(qty, d.unit || r.unit).qty, 'transit');
  });

  (supplyRequests || []).filter(req => sameProject(req) && isActiveSupplyRequestStatus(req.status)).forEach(req => {
    const pending = new Map();
    const reserve = (row, qty, unit, priorReceipt = 0) => {
      if (!row) return;
      const line = pending.get(row) || {open: 0, priorReceipt: 0};
      line.open += materialQty(qty, unit || row.unit).qty;
      line.priorReceipt += materialQty(priorReceipt, unit || row.unit).qty;
      pending.set(row, line);
    };
    parseSupplyItems(req).forEach((it, itemIndex) => {
      const requestPackage = sourcePackageOf(it, req);
      if (!sourcePackageMatches(requestPackage)) return;
      const original = ensure(it.materialName || it.name, it.unit, requestPackage);
      const quantity = toNum(it.quantity);
      const allocations = (req.supplyTransferAllocations || [])
        .filter(allocation => Number(allocation?.requestItemIndex) === itemIndex);
      if (!allocations.length) {
        reserve(original, quantity, it.unit);
        return;
      }
      const resolved = [];
      let allocated = 0;
      let remainingOpen = quantity;
      let failureReason = '';
      allocations.forEach(allocation => {
        if (failureReason) return;
        const allocationQty = Number(allocation?.quantity);
        const allocationRemaining = Number(allocation?.remainingQuantity);
        if (allocation?.state !== 'ready' || !Number.isFinite(allocationQty) || allocationQty <= 0 ||
            !Number.isFinite(allocationRemaining) || allocationRemaining < 0) {
          failureReason = allocation?.reasonCode || 'allocation_projection_invalid';
          return;
        }
        const targetRows = Object.values(rows).filter(row => (
          (row.planDetails || []).some(detail => (
            Number(detail?.estimateId) === Number(allocation.targetEstimateId)
            && Number(detail?.sectionIndex) === Number(allocation.targetSectionIndex)
            && Number(detail?.itemIndex) === Number(allocation.targetItemIndex)
            && detail?.materialName === allocation.targetMaterialName
            && _normalizeUnit(detail?.normalizedUnit || detail?.unit || row.unit)
              === _normalizeUnit(allocation.targetUnit)
            && String(detail?.packageName || row.workPackage || '').trim()
              === String(allocation.targetWorkPackage || '').trim()
          ))
        ));
        if (targetRows.length !== 1) {
          failureReason = 'target_projection_identity_invalid';
          return;
        }
        allocated += allocationQty;
        remainingOpen = Math.min(remainingOpen, allocationRemaining);
        resolved.push({row: targetRows[0], quantity: allocationQty, unit: allocation.targetUnit});
      });
      if (!failureReason && (allocated > quantity + 0.000001 ||
          allocated + remainingOpen > quantity + 0.000001)) {
        failureReason = 'allocation_quantity_exceeds_request';
      }
      if (failureReason) {
        addQty(original, 'requested', quantity, it.unit);
        if (original) original.supplyAllocationIssues.push({
          code: 'supply_allocation_needs_review',
          reasonCode: failureReason,
          requestId: req.id,
          requestItemIndex: itemIndex,
        });
        return;
      }
      // The transfer ledger already excludes receipts at the time of transfer.
      reserve(original, remainingOpen, it.unit, Math.max(0, quantity - allocated - remainingOpen));
      resolved.forEach(target => addQty(target.row, 'requested', target.quantity, target.unit));
    });
    pending.forEach(({open, priorReceipt}, row) => {
      const batch = batches.get(batchKey(req.id, row));
      const acceptedSince = Math.max(0, (batch?.accepted || 0) - priorReceipt);
      const outstanding = open - acceptedSince - (batch?.transit || 0);
      if (req.status === 'Проблема поставки' || outstanding < -0.000001) row.deliveryReview = true;
      row.requested += Math.max(0, outstanding);
    });
  });

  (estimateWorkNormRequirementRows(project, workPackage) || []).forEach(n => {
    const normPackage = (n.packageNames || []).find(Boolean) || n.packageName || '';
    const r = ensure(n.name, n.unit, normPackage);
    if (!r) return;
    addQty(r, 'normPlanQty', n.planQty, n.unit);
    (n.sections || []).forEach(s => { if (s && !r.normSections.includes(s)) r.normSections.push(s); });
    (n.normSources || []).forEach(src => { if (src && !r.normSources.includes(src)) r.normSources.push(src); });
    (n.works || []).forEach(w => {
      const workName = w?.name || '';
      if (workName && !r.workRefs.includes(workName)) r.workRefs.push(workName);
      if (workName && !r.normWorks.some(x => x.name === workName && x.section === w.section)) r.normWorks.push(w);
    });
    r.normDetails.push(n);
  });

  const materialRowMatchesPackage = (row) => {
    if (!workPackage) return true;
    const planPackages = (row.planDetails || []).map(d => d.packageName).filter(Boolean);
    const invalidPackages = (row.invalidPlanDetails || []).map(d => d.packageName).filter(Boolean);
    const normPackages = (row.normDetails || []).flatMap(d => d.packageNames || []).filter(Boolean);
    const transferPackages = (row.holders ? Object.values(row.holders) : [])
      .flatMap(h => (h.transfers || []).map(t => t.workPackage || t.work_package).filter(Boolean));
    const hasStrictSourceActivity = (row.received || 0) || (row.stock || 0) || (row.requested || 0) ||
      (row.inTransit || 0) || (row.movedIn || 0) || (row.movedOut || 0) || (row.issued || 0) || (row.used || 0);
    if (hasStrictSourceActivity) return true;
    return [...planPackages, ...invalidPackages, ...normPackages, ...transferPackages].includes(workPackage);
  };

  const displayUnitState = (row) => {
    const detailUnits = [
      ...(row.planDetails || []),
      ...(row.invalidPlanDetails || []),
      ...(row.invoiceDetails || []),
      ...(row.supplyDetails || []),
      ...(row.movementDetails || []),
    ].flatMap(detail => [detail.unit, detail.normalizedUnit, detail.sourceUnit]);
    const units = [
      row.unit,
      ...Object.keys(row.stockByUnit || {}),
      ...Object.keys(row.usedByUnit || {}),
      ...Object.keys(row.sourceUnitValues || {}),
      ...Object.keys(row.unitSources || {}),
      ...Object.values(row.holders || {}).map(holder => holder.unit),
      ...detailUnits,
    ].map(value => _normalizeUnit(normalizeMeasure(1, value).unit || value)).filter(Boolean);
    const sheetMaterial = m29DisplayUnit(row.name, 'л') === 'лист';
    const sheetUnitsOnly = sheetMaterial && units.length > 0 && units.every(unit => ['л', 'лист'].includes(unit));
    return {
      unit: sheetUnitsOnly ? 'лист' : row.unit,
      unitMismatch: sheetUnitsOnly ? false : row.unitMismatch,
    };
  };

  return Object.values(rows).filter(materialRowMatchesPackage).map(r => {
    const display = displayUnitState(r);
    const detailPackages = [
      ...(r.planDetails || []).map(d => d.packageName),
      ...(r.invalidPlanDetails || []).map(d => d.packageName),
      ...(r.normDetails || []).flatMap(d => d.packageNames || []),
      ...(r.invoiceDetails || []).map(d => d.workPackage),
      ...(r.supplyDetails || []).map(d => d.workPackage),
      ...(r.movementDetails || []).map(d => d.workPackage),
    ].map(v => String(v || '').trim()).filter(Boolean);
    const rowPackage = requiredPackage || r.workPackage || detailPackages[0] || '';
    const movedNet = r.movedIn + r.issuedFromMain - r.movedOut;
    const supplied = r.received + movedNet;
    const estimatePlanQty = Number(r.planQty || 0);
    const normPlanQty = Number(r.normPlanQty || 0);
    const hasEstimatePlan = estimatePlanQty > 0;
    const controlPlanQty = hasEstimatePlan ? estimatePlanQty : normPlanQty;
    const normOverEstimateQty = estimatePlanQty > 0 ? Math.max(0, normPlanQty - estimatePlanQty) : normPlanQty;
    const normWithoutEstimateQty = !hasEstimatePlan ? normPlanQty : 0;
    const estimateOverNormQty = normPlanQty > 0 ? Math.max(0, estimatePlanQty - normPlanQty) : 0;
    const usedOverEstimateQty = estimatePlanQty > 0 ? Math.max(0, (r.used || 0) - estimatePlanQty) : 0;
    const invalidPlanCount = (r.invalidPlanDetails || []).length;
    const reviewIssues = buildMaterialPlanningReviewIssues({...r, unitMismatch: display.unitMismatch, invalidPlanCount});
    const reviewRequired = reviewIssues.length > 0;
    const procurementEligible = hasEstimatePlan && !reviewRequired;
    const toBuy = procurementEligible ? Math.max(0, estimatePlanQty - supplied - (r.requested || 0) - (r.inTransit || 0)) : 0;
    const coveredWithPipeline = supplied + (r.requested || 0) + (r.inTransit || 0);
    const hasMaterialActivity = coveredWithPipeline > 0 || (r.stock || 0) > 0 || (r.issued || 0) > 0 || (r.used || 0) > 0;
    const holders = Object.values(r.holders || {}).map(h => ({
      ...h,
      balance: Math.max(0, (h.issued || 0) - (h.used || 0) - (h.returned || 0)),
    })).filter(h => (h.issued || 0) > 0 || (h.pending || 0) > 0 || (h.used || 0) > 0)
      .sort((a, b) => (b.balance - a.balance) || (b.pending - a.pending) || a.name.localeCompare(b.name, 'ru'));
    const masterBalance = holders.reduce((sum, h) => sum + (h.balance || 0), 0);
    const pendingAtMasters = holders.reduce((sum, h) => sum + (h.pending || 0), 0);
    const usedWithoutIssue = Math.max(0, (r.used || 0) - r.directWriteoff - (r.issuedSigned || 0));
    const expectedStock = supplied - (r.issued || 0) + (r.returnedFromMasters || 0) - usedWithoutIssue - r.directWriteoff;
    const stockDiff = (r.stock || 0) - expectedStock;
    // Invoice/supply amounts stay authoritative. Transferred stock has no object
    // receipt, so cost is the material still belonging to the project: remaining
    // stock plus consumed/issued quantity, or net transfers when those are loaded.
    // Write-off must not reduce «Материалы факт».
    let receivedSum = Number(r.receivedSum || 0);
    let writeoffCost = 0;
    let valuationExplicitSourceValue = 0;
    let valuationMovedValueNet = 0;
    let valuationEffectiveTransferValue = 0;
    if (!r.invoiceDetails.length && !r.supplyDetails.length &&
        (Number(r.stockPrice || 0) > 0 || Number(r.movementValueIn || 0) > 0 || Number(r.movementValueOut || 0) > 0
          || Number(r.transferValue || 0) || Object.keys(r.sourceUnitValues || {}).length > 0
          || Object.keys(r.warehouseWriteoffSourceValues || {}).length > 0)) {
      // Value the current balance and each accepted write-off exactly once.
      // Never multiply a quantity by a price from an incompatible unit.
      const sameStockUnit = !r.unitMismatch || !r.stockPriceUnit || r.stockPriceUnit === materialUnit(r.unit);
      const stockQtyAtPriceUnit = Number(r.stockByUnit?.[r.stockPriceUnit] ?? (sameStockUnit ? r.stock : 0));
      const heldAtPriceUnit = sameStockUnit ? masterBalance + pendingAtMasters : 0;
      const currentStockValue = Number(r.stockPrice || 0) > 0
        ? (stockQtyAtPriceUnit + heldAtPriceUnit) * Number(r.stockPrice)
        : 0;
      writeoffCost = Object.entries(r.usedByUnit || {}).reduce((sum, [unit, qty]) => {
        let unitPrice = 0;
        if (r.stockPriceUnit === unit) unitPrice = Number(r.stockPrice || 0);
        const receiptSource = r.sourceUnitValues?.[unit];
        const exactSource = r.warehouseWriteoffSourceValues?.[unit];
        if (!unitPrice && receiptSource && Number(receiptSource.quantity) > 0) {
          unitPrice = Number(receiptSource.value || 0) / Number(receiptSource.quantity);
        }
        if (!unitPrice && exactSource && Number(exactSource.quantity) > 0) {
          unitPrice = Number(exactSource.value || 0) / Number(exactSource.quantity);
        }
        const directQty = Number(r.directWriteoffByUnit?.[unit] || 0);
        const journalQty = Math.max(0, Number(qty || 0) - directQty);
        const personalQty = Number(r.personalUsedByUnit?.[unit] || 0);
        const legacyQty = Number(r.legacyUsedByUnit?.[unit] || 0);
        const warehouseQty = Number(r.warehouseUsedByUnit?.[unit] || 0);
        const confirmedWarehouseQty = Number(r.confirmedWarehouseUsedByUnit?.[unit] || 0);
        const sourceQty = exactSource && Number(exactSource.quantity) > 0
          ? Math.min(warehouseQty, Number(exactSource.quantity))
          : 0;
        // Only explicit warehouse quantities consume the exact source bucket.
        // Old journal rows and version-2 warehouseQuantity without a source
        // bucket remain independently valued.
        const fallbackWarehouseQty = exactSource ? 0 : confirmedWarehouseQty;
        const pricedPersonalQty = Math.min(
          Math.max(0, journalQty - sourceQty),
          personalQty + legacyQty + fallbackWarehouseQty,
        );
        const warehouseValue = sourceQty > 0
          ? Number(exactSource.value || 0) * sourceQty / Number(exactSource.quantity || sourceQty)
          : 0;
        const priceMatchesUnit = r.stockPriceUnit === unit;
        const personalUnitPrice = Number(r.stockPrice || 0) > 0 && priceMatchesUnit
          ? Number(r.stockPrice)
          : unitPrice;
        const personalValue = personalUnitPrice > 0 ? pricedPersonalQty * personalUnitPrice : 0;
        const directValue = personalUnitPrice > 0 ? directQty * personalUnitPrice : 0;
        return sum + warehouseValue + personalValue + directValue;
      }, 0);
      valuationExplicitSourceValue = currentStockValue + writeoffCost;
      valuationMovedValueNet = Math.max(0, Number(r.movementValueIn || 0) - Number(r.movementValueOut || 0));
      const linkedGross = Object.values(r.transferSources || {}).reduce((sum, source) => sum + Number(source.value || 0), 0);
      const linkedNet = Object.values(r.transferSources || {}).reduce((sum, source) => {
        const quantity = Number(source.quantity || 0);
        if (quantity <= 0) return sum;
        const netQuantity = Math.max(0, quantity - Number(source.returned || 0));
        return sum + Number(source.value || 0) * netQuantity / quantity;
      }, 0);
      const unlinkedValue = Math.max(0, Number(r.transferValue || 0) - linkedGross);
      const outgoingMovementValue = Math.max(0, Number(r.movementValueOut || 0));
      valuationEffectiveTransferValue = roundKopecks(Math.max(0, unlinkedValue + linkedNet - outgoingMovementValue));
      receivedSum = roundKopecks(Math.max(valuationExplicitSourceValue, valuationMovedValueNet, valuationEffectiveTransferValue));
    }
    return {
      ...r,
      displayUnit: display.unit,
      workPackage: rowPackage,
      packageName: rowPackage,
      planSourceCount: (r.planDetails || []).length,
      invalidPlanCount,
      reviewIssues,
      reviewReasons: reviewIssues.map(issue => issue.label),
      reviewRequired,
      procurementEligible,
      procurementBlockedReason: reviewRequired ? reviewIssues.map(issue => issue.label).join('; ') : '',
      identityStatus: (r.aliasIds || []).length > 0 ? 'confirmed_alias' : (r.aliases || []).length > 0 ? 'unconfirmed_alias' : 'exact',
      planningSource: hasEstimatePlan ? 'estimate' : normPlanQty > 0 ? 'norm_hint' : 'activity',
      movedNet,
      supplied,
      // Keep valuation floors available to summary normalization. A duplicate
      // source may be removed only when the explicit-source value actually
      // determined this row's receivedSum; independent movement/transfer
      // valuation must remain intact.
      valuationExplicitSourceValue,
      valuationMovedValueNet,
      valuationEffectiveTransferValue,
      holders,
      masterBalance,
      pendingAtMasters,
      usedWithoutIssue,
      expectedStock,
      stockDiff,
      receivedSum,
      writeoffCost,
      unitMismatch: display.unitMismatch,
      stockMismatch: Math.abs(stockDiff) > 0.0001,
      estimatePlanQty,
      normPlanQty,
      controlPlanQty,
      procurementPlanQty: hasEstimatePlan ? estimatePlanQty : 0,
      eligibleProcurementPlanQty: procurementEligible ? estimatePlanQty : 0,
      normWithoutEstimateQty,
      normSourceCount: (r.normDetails || []).length,
      normOverEstimateQty,
      estimateOverNormQty,
      usedOverEstimateQty,
      usedOverControlQty: controlPlanQty > 0 ? Math.max(0, (r.used || 0) - controlPlanQty) : 0,
      usedOverNormQty: normPlanQty > 0 ? Math.max(0, (r.used || 0) - normPlanQty) : 0,
      spendPct: controlPlanQty > 0 ? Math.min(999, Math.round((r.used || 0) / controlPlanQty * 100)) : 0,
      shortage: hasEstimatePlan ? Math.max(0, estimatePlanQty - supplied) : 0,
      toBuy,
      coveredWithPipeline,
      over: controlPlanQty > 0 ? Math.max(0, supplied - controlPlanQty) : coveredWithPipeline,
      isOutsideEstimate: !estimatePlanQty && !normPlanQty && hasMaterialActivity,
      coveragePct: controlPlanQty > 0 ? Math.min(999, Math.round(supplied / controlPlanQty * 100)) : 0,
    };
  }).sort((a, b) => (b.toBuy - a.toBuy) || (b.shortage - a.shortage) || (b.isOutsideEstimate - a.isOutsideEstimate) || a.name.localeCompare(b.name, 'ru'));
};

export const buildMaterialControlSummary = (rows = []) => {
  // A warehouse source can be emitted again by a work-package write-off even
  // though its accepted invoice/movement already values the source stock row.
  // Remove only that exact source value; never subtract an unrelated package.
  const authoritativeSourceIds = new Set(rows
    .filter(r => (r.invoiceDetails || []).length || (r.supplyDetails || []).length)
    .flatMap(r => Object.keys(r.stockSourceIds || {})));
  const normalizedRows = rows.map(row => {
    const duplicateSourceValue = Object.values(row.warehouseWriteoffSourceValues || {}).reduce((sum, source) => (
      sum + Object.entries(source.sourceIds || {}).reduce((sourceSum, [sourceId, value]) => (
        authoritativeSourceIds.has(sourceId) && !row.stockSourceIds?.[sourceId]
          ? sourceSum + Number(value || 0)
          : sourceSum
      ), 0)
    ), 0);
    // A row with its own invoice/supply evidence did not include this
    // warehouse source in writeoffCost, so its independent receipt must stay.
    if (duplicateSourceValue <= 0 || (row.invoiceDetails || []).length || (row.supplyDetails || []).length) return row;
    const explicitSourceValue = Number(row.valuationExplicitSourceValue || 0);
    const valuationFloor = Math.max(
      Number(row.valuationMovedValueNet || 0),
      Number(row.valuationEffectiveTransferValue || 0),
    );
    // Do not subtract a duplicate warehouse source from an independent
    // movement/transfer floor. The source value only participated in the
    // row total when the explicit-source valuation was strictly above that
    // floor; otherwise it was not part of receivedSum at all.
    const duplicateWasInTotal = explicitSourceValue > valuationFloor;
    if (!duplicateWasInTotal) return row;
    const normalizedExplicitSourceValue = Math.max(0, explicitSourceValue - duplicateSourceValue);
    const normalizedReceivedSum = roundKopecks(Math.max(
      normalizedExplicitSourceValue,
      valuationFloor,
    ));
    return {
      ...row,
      writeoffCost: roundKopecks(Math.max(0, Number(row.writeoffCost || 0) - duplicateSourceValue)),
      receivedSum: normalizedReceivedSum,
    };
  });
  const planRows = normalizedRows.filter(r => r.planQty > 0);
  const suppliedRows = normalizedRows.filter(r => r.supplied > 0);
  const invoiceRows = normalizedRows.filter(r => r.invoiceReceived > 0);
  const deliveryRows = normalizedRows.filter(r => r.supplyReceived > 0);
  const movedRows = normalizedRows.filter(r => r.movedNet !== 0);
  const toBuyRows = normalizedRows.filter(r => r.toBuy > 0);
  const outsideRows = normalizedRows.filter(r => r.isOutsideEstimate);
  const overRows = normalizedRows.filter(r => r.over > 0);
  const mismatchRows = normalizedRows.filter(r => r.unitMismatch);
  const stockMismatchRows = normalizedRows.filter(r => r.stockMismatch);
  const masterBalanceRows = normalizedRows.filter(r => r.masterBalance > 0);
  const usedWithoutIssueRows = normalizedRows.filter(r => r.issued > 0 && r.usedWithoutIssue > 0);
  const invalidPlanRows = normalizedRows.filter(r => r.invalidPlanCount > 0);
  const reviewRows = normalizedRows.filter(r => r.reviewRequired);
  const normRows = normalizedRows.filter(r => r.normPlanQty > 0);
  const normOverEstimateRows = normalizedRows.filter(r => r.normOverEstimateQty > 0);
  const normWithoutEstimateRows = normalizedRows.filter(r => r.normWithoutEstimateQty > 0);
  const usedOverControlRows = normalizedRows.filter(r => r.usedOverControlQty > 0);
  const usedOverEstimateRows = normalizedRows.filter(r => r.usedOverEstimateQty > 0);
  const planSum = roundKopecks(normalizedRows.reduce((s, r) => s + Number(r.planSum || 0), 0));
  const suppliedSum = roundKopecks(normalizedRows.reduce((s, r) => s + Number(r.receivedSum || 0), 0));
  return {
    rows: normalizedRows,
    planRows,
    suppliedRows,
    invoiceRows,
    deliveryRows,
    movedRows,
    toBuyRows,
    outsideRows,
    overRows,
    mismatchRows,
    stockMismatchRows,
    masterBalanceRows,
    usedWithoutIssueRows,
    invalidPlanRows,
    reviewRows,
    normRows,
    normOverEstimateRows,
    normWithoutEstimateRows,
    usedOverControlRows,
    usedOverEstimateRows,
    planSum,
    suppliedSum,
  };
};
