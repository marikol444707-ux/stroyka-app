export const emptySupplierForm = () => ({
  name: '',
  phone: '',
  email: '',
  specialization: '',
  category: 'Сыпучие и бетон',
  rating: 5.0,
  status: 'Активный',
  inn: '',
  kpp: '',
  ogrn: '',
  legalAddress: '',
  actualAddress: '',
  bank: '',
  bik: '',
  account: '',
  korAccount: '',
  directorName: '',
  directorPosition: '',
  contractUrl: '',
  contractNumber: '',
  contractDate: '',
  licenseUrl: '',
  priceUrl: '',
  website: '',
  notes: '',
  sourceType: 'manual',
  sourceDetail: '',
});

export const normalizeSupplierPayload = (supplier = {}) => ({
  ...emptySupplierForm(),
  ...supplier,
  legalAddress: supplier.legalAddress || supplier.legal_address || '',
  actualAddress: supplier.actualAddress || supplier.actual_address || '',
  korAccount: supplier.korAccount || supplier.kor_account || '',
  directorName: supplier.directorName || supplier.director_name || '',
  directorPosition: supplier.directorPosition || supplier.director_position || '',
  contractUrl: supplier.contractUrl || supplier.contract_url || '',
  contractNumber: supplier.contractNumber || supplier.contract_number || '',
  contractDate: String(supplier.contractDate || supplier.contract_date || '').slice(0, 10),
  licenseUrl: supplier.licenseUrl || supplier.license_url || '',
  priceUrl: supplier.priceUrl || supplier.price_url || '',
  sourceType: supplier.sourceType || supplier.source_type || 'manual',
  sourceDetail: supplier.sourceDetail || supplier.source_detail || '',
});

export const normalizeSupplierNameKey = value => String(value || '')
  .toLowerCase()
  .replace(/ё/g, 'е')
  .replace(/(?:,|\s)\s*(инн|кпп|огрн|огрнип|тел\.?|телефон|р\/с|расч[её]тн|адрес)(?=$|[^а-яa-z]).*$/g, ' ')
  .replace(/(^|[^а-яa-z])(инн|кпп|огрн|огрнип)\s*[:№#-]?\s*\d+(?=$|[^а-яa-z])/g, ' ')
  .replace(/\b(ооо|оао|ао|пао|зао|ип|индивидуальный предприниматель)\b/g, ' ')
  .replace(/[.,;:()«»"'`/\\]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export const normalizeSupplierDigits = value => String(value || '').replace(/\D/g, '');

export const hasSupplierLegalIdentity = supplier => {
  const inn = normalizeSupplierDigits(supplier?.inn || supplier?.supplierInn || supplier?.supplier_inn);
  const ogrn = normalizeSupplierDigits(supplier?.ogrn || supplier?.supplierOgrn || supplier?.supplier_ogrn);
  return [10, 12].includes(inn.length) || [13, 15].includes(ogrn.length);
};

// Legal identity and contact hints have different purposes. A common contact
// (including a bookkeeper or dispatcher) is not evidence that firms are one.
const supplierInn = row => normalizeSupplierDigits(row?.inn || row?.supplierInn || row?.supplier_inn);
const supplierOgrn = row => normalizeSupplierDigits(row?.ogrn || row?.supplierOgrn || row?.supplier_ogrn);
const validInn = row => [10, 12].includes(supplierInn(row).length) ? supplierInn(row) : '';
const validOgrn = row => [13, 15].includes(supplierOgrn(row).length) ? supplierOgrn(row) : '';
const supplierCompanyKey = row => Number(row?.companyId || row?.company_id) || 0;
const distinctSupplierInn = (left, right) => Boolean(validInn(left) && validInn(right) && validInn(left) !== validInn(right));
const distinctSupplierCompany = (left, right) => Boolean(supplierCompanyKey(left) && supplierCompanyKey(right)
  && supplierCompanyKey(left) !== supplierCompanyKey(right));

// Prefer INN; OGRN can identify a row without INN but cannot bridge two INNs.
// The company scope also applies to legacy display groups.
const supplierGroupingIdentity = row => {
  const identity = validInn(row) ? 'inn:' + validInn(row) : validOgrn(row) ? 'ogrn:' + validOgrn(row) : '';
  return identity ? supplierCompanyKey(row) + ':' + identity : '';
};

export const normalizeSupplierEmail = value => String(value || '').trim().toLowerCase();

export const normalizeSupplierRecordName = value => String(value || '')
  .toLowerCase()
  .replace(/ё/g, 'е')
  .replace(/[.,;:()«»"'`/\\]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export const supplierKeysMatch = (left, right) => {
  if (!left || !right) return false;
  if (left === right) return true;
  const short = left.length < right.length ? left : right;
  const long = left.length < right.length ? right : left;
  return short.length >= 6 && long.includes(short);
};

const supplierNameNoiseTokens = new Set([
  'ооо', 'оао', 'ао', 'пао', 'зао', 'ип',
  'из', 'по', 'для', 'накладной', 'накладная', 'счет', 'счета',
]);

const supplierNameTokens = value => (
  normalizeSupplierNameKey(value)
    .split(' ')
    .filter(token => token.length >= 1 && !supplierNameNoiseTokens.has(token))
);

const supplierPersonInitialMatch = (leftTokens, rightTokens) => {
  const hasInitials = leftTokens.length >= 3 && leftTokens[1]?.length === 1 && leftTokens[2]?.length === 1;
  const hasFullName = rightTokens.length >= 3 && rightTokens[1]?.length > 1 && rightTokens[2]?.length > 1;
  if (!hasInitials || !hasFullName) return false;
  return (
    leftTokens[0] === rightTokens[0]
    && rightTokens[1].startsWith(leftTokens[1])
    && rightTokens[2].startsWith(leftTokens[2])
  );
};

export const supplierNameDuplicateReason = (left, right) => {
  if (distinctSupplierInn(left, right) || distinctSupplierCompany(left, right)) return '';
  const leftTokens = supplierNameTokens(left?.name || left?.supplierName || left?.supplier_name || left?.supplier || '');
  const rightTokens = supplierNameTokens(right?.name || right?.supplierName || right?.supplier_name || right?.supplier || '');
  const leftNameTokens = leftTokens.filter(token => token.length >= 2);
  const rightNameTokens = rightTokens.filter(token => token.length >= 2);
  const leftKey = leftNameTokens.join(' ');
  const rightKey = rightNameTokens.join(' ');
  if (!leftKey || !rightKey) return '';
  if (leftKey === rightKey) return 'совпадает название';
  if (supplierPersonInitialMatch(leftTokens, rightTokens) || supplierPersonInitialMatch(rightTokens, leftTokens)) return 'похожее ФИО';
  if (supplierKeysMatch(leftKey, rightKey)) return 'похожее название';
  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  const common = [...leftSet].filter(token => rightSet.has(token));
  if (common.length >= 2 && common.length >= Math.min(leftSet.size, rightSet.size, 3)) {
    return 'похожее название';
  }
  return '';
};

export const supplierIdentityKeys = supplier => {
  const inn = normalizeSupplierDigits(supplier?.inn || supplier?.supplierInn || supplier?.supplier_inn);
  const ogrn = normalizeSupplierDigits(supplier?.ogrn || supplier?.supplierOgrn || supplier?.supplier_ogrn);
  const email = normalizeSupplierEmail(supplier?.email || supplier?.supplierEmail || supplier?.supplier_email);
  const phone = normalizeSupplierDigits(supplier?.phone || supplier?.supplierPhone || supplier?.supplier_phone);
  return [
    [10, 12].includes(inn.length) ? 'inn:' + inn : '',
    [13, 15].includes(ogrn.length) ? 'ogrn:' + ogrn : '',
    email && email.includes('@') ? 'email:' + email : '',
    phone.length >= 7 ? 'phone:' + phone : '',
  ].filter(Boolean);
};

export const SUPPLIER_SOURCE_META = {
  manual: { label: 'Вручную', color: '#64748b' },
  invite_link: { label: 'По ссылке', color: '#2563eb' },
  owner_confirmed_connection: { label: 'Подтверждено владельцем', color: '#2563eb' },
  linked_account: { label: 'Связан вручную', color: '#7c3aed' },
  warehouse_invoice: { label: 'Из накладной', color: '#0f766e' },
  max_invoice: { label: 'MAX-накладная', color: '#0891b2' },
  site: { label: 'С сайта', color: '#ea580c' },
  crm: { label: 'CRM', color: '#f97316' },
  other: { label: 'Другой источник', color: '#475569' },
};

export const SOURCE_FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'needs_review', label: 'Проверка' },
  { id: 'invite_link', label: 'Ссылка' },
  { id: 'site', label: 'Сайт/CRM' },
  { id: 'warehouse_invoice', label: 'Накладная' },
  { id: 'manual', label: 'Вручную' },
  { id: 'linked_account', label: 'Связанные' },
];

export const sourceMeta = type => SUPPLIER_SOURCE_META[type] || SUPPLIER_SOURCE_META.other;

export const supplierHasStrongIdentity = supplier => (
  (supplier?._supplierIdentityKeys || supplierIdentityKeys(supplier)).length > 0
);

export const supplierMatchesRecord = (supplier, record) => {
  const ids = new Set((supplier?._supplierIds || [supplier?.id]).map(id => Number(id)).filter(Boolean));
  const recordId = Number(record?.supplierId || record?.supplier_id || 0);
  if (supplier?._companyScoped) {
    const recordCompanyId = record?.companyId ?? record?.company_id;
    if (recordCompanyId != null && Number(recordCompanyId) !== Number(supplier.companyId)) return false;
    // A catalog merge is an explicit server relationship, not a name match.
    // Unassigned legacy documents must not be attributed to a company card.
    return Boolean(recordId && ids.has(recordId));
  }
  if (distinctSupplierCompany(supplier, record)) return false;
  if (recordId) return ids.has(recordId);
  if (distinctSupplierInn(supplier, record)) return false;
  const recordName = normalizeSupplierRecordName(record?.supplierName || record?.supplier_name || record?.supplier || '');
  return Boolean(recordName && (supplier?._supplierRecordNames || []).includes(recordName));
};

export const supplierSourceInfo = (supplier, stats = {}) => {
  const rawTypes = [
    supplier?.sourceType,
    supplier?.source_type,
    ...(supplier?._supplierSourceTypes || []),
  ].filter(Boolean);
  const types = Array.from(new Set(rawTypes));
  const hasLinkedAccount = supplier?.userId || supplier?.user_id || supplier?.registeredAt || supplier?.registered_at;
  if (hasLinkedAccount && !types.includes('invite_link') && !types.includes('linked_account')) {
    types.push('invite_link');
  }
  if ((stats.warehouseInvoices || []).length > 0 && !types.includes('warehouse_invoice')) {
    types.push('warehouse_invoice');
  }
  if (!types.length) types.push('manual');
  const sourcePriority = ['warehouse_invoice', 'max_invoice', 'invite_link', 'site', 'crm', 'linked_account', 'manual'];
  const primary = sourcePriority.find(type => types.includes(type)) || types[0];
  const filterTypes = types.flatMap(type => type === 'crm' ? ['crm', 'site'] : [type]);
  const details = [
    supplier?.sourceDetail,
    supplier?.source_detail,
    ...(supplier?._supplierSourceDetails || []),
  ].filter(Boolean);
  return {
    primary,
    types,
    filterTypes,
    label: sourceMeta(primary).label,
    detail: details[0] || '',
  };
};

export const supplierReviewInfo = (supplier, stats = {}, possibleDuplicates = []) => {
  const sourceInfo = supplierSourceInfo(supplier, stats);
  const reasons = [];
  const status = String(supplier?.status || '').trim().toLowerCase();
  const fromInvoice = sourceInfo.types.some(type => ['warehouse_invoice', 'max_invoice'].includes(type));
  const linkedAccount = Boolean(supplier?.userId || supplier?.user_id || supplier?.registeredAt || supplier?.registered_at);

  if (status === 'нужно уточнение') {
    reasons.push('карточка в статусе "Нужно уточнение"');
  }
  if (fromInvoice && !supplierHasStrongIdentity(supplier)) {
    reasons.push('создан из накладной без ИНН/ОГРН/email/телефона');
  }
  if (fromInvoice && !linkedAccount && !supplierHasStrongIdentity(supplier)) {
    reasons.push('нет живого кабинета поставщика');
  }
  if ((possibleDuplicates || []).length > 0) {
    reasons.push('есть похожие карточки');
  }
  if (Number(supplier?._duplicateCount || 0) > 1 && !supplier?._companyScoped) {
    reasons.push('есть объединённые дубли карточек');
  }
  if (Number(stats?.duplicateDocumentsCount || 0) > 0) {
    reasons.push('есть скрытые дубли документов');
  }

  return {
    needsReview: reasons.length > 0,
    reasons,
    label: reasons[0] || '',
  };
};

const supplierDocumentNumberKey = value => String(value || '')
  .toLowerCase()
  .replace(/\s+/g, '')
  .trim();

const supplierDocumentTextKey = value => String(value || '')
  .toLowerCase()
  .replace(/ё/g, 'е')
  .replace(/\s+/g, ' ')
  .trim();

const supplierDocumentNumber = value => {
  const num = Number(String(value || 0).replace(/\s+/g, '').replace(',', '.'));
  return Number.isFinite(num) ? num : 0;
};

const supplierDocumentItemName = item => item?.materialName || item?.material_name || item?.name || '';

const supplierDocumentItemTotal = item => {
  const line = supplierDocumentNumber(item?.lineTotal || item?.line_total);
  return line > 0
    ? line
    : supplierDocumentNumber(item?.quantity) * supplierDocumentNumber(item?.price || item?.pricePerUnit || item?.price_per_unit);
};

const supplierDocumentItemsTotal = invoice => (invoice?.items || []).reduce((sum, item) => sum + supplierDocumentItemTotal(item), 0);

const supplierDocumentItemSignature = item => [
  supplierDocumentTextKey(supplierDocumentItemName(item)),
  supplierDocumentTextKey(item?.unit || item?.unitName || item?.unit_name),
  supplierDocumentNumber(item?.quantity).toFixed(4),
  supplierDocumentNumber(item?.price || item?.pricePerUnit || item?.price_per_unit).toFixed(2),
  supplierDocumentItemTotal(item).toFixed(2),
].join('|');

export const supplierDocumentItemsSignature = items => (items || [])
  .map(supplierDocumentItemSignature)
  .filter(Boolean)
  .sort()
  .join('||');

export const warehouseInvoiceDocumentKey = invoice => {
  const number = supplierDocumentNumberKey(invoice?.number || invoice?.invoiceNumber || invoice?.invoice_number);
  const date = String(invoice?.date || invoice?.invoiceDate || invoice?.createdAt || '').slice(0, 10);
  const supplier = normalizeSupplierNameKey(invoice?.supplierName || invoice?.supplier_name || invoice?.supplier || '');
  const place = supplierDocumentTextKey(invoice?.project || invoice?.location || invoice?.warehouseTarget || '');
  const totalValue = supplierDocumentNumber(invoice?.totalWithVat || invoice?.total_with_vat) || supplierDocumentItemsTotal(invoice);
  const total = totalValue.toFixed(2);
  const itemKey = supplierDocumentItemsSignature(invoice?.items || []);
  if (number && (totalValue > 0 || itemKey)) return ['warehouse-number', number, date, place, total, itemKey].join('|');
  if (number) return ['warehouse-number-supplier', number, date, supplier, place].join('|');
  if (date && supplier && itemKey) return ['warehouse-content', date, supplier, place, total, itemKey].join('|');
  return invoice?.id ? 'warehouse-id:' + invoice.id : '';
};

export const groupSuppliers = suppliers => {
  const groups = new Map();
  const keyIndex = new Map();

  const input = suppliers || [];
  const knownById = new Map(input.map(row => [`${supplierCompanyKey(row)}:${row.id}`, row]));
  const relationInns = new Map();
  const knownScopes = new Map();
  input.forEach(row => {
    const id = Number(row.id);
    if (!knownScopes.has(id)) knownScopes.set(id, new Set());
    knownScopes.get(id).add(supplierCompanyKey(row));
    const canonical = Number(row.canonicalSupplierId || row.canonical_supplier_id || row.id);
    const key = `${supplierCompanyKey(row)}:${canonical}`;
    if (!relationInns.has(key)) relationInns.set(key, new Set());
    if (validInn(row)) relationInns.get(key).add(validInn(row));
  });
  const relationInfo = supplier => {
    const explicitIds = supplier?.relatedSupplierIds || supplier?.related_supplier_ids || [];
    const explicitCanonicalId = Number(
      supplier?.canonicalSupplierId || supplier?.canonical_supplier_id || 0
    );
    const scope = supplierCompanyKey(supplier);
    const ids = Array.from(new Set([
      ...explicitIds,
      supplier?.id,
    ].map(id => Number(id)).filter(id => id && (!knownScopes.has(id) || knownScopes.get(id).has(scope))))).sort((a, b) => a - b);
    const canonicalId = Number(
      explicitCanonicalId
      || (ids.length > 1 ? ids[0] : supplier?.id)
      || 0
    );
    // Even stale relationship metadata must not hide a contradictory legal identity.
    if (knownScopes.has(canonicalId) && !knownScopes.get(canonicalId).has(scope)) {
      return {ids: [Number(supplier.id)].filter(Boolean), canonicalId: Number(supplier.id), explicit: false};
    }
    const inns = new Set(relationInns.get(`${scope}:${canonicalId}`) || []);
    ids.forEach(id => {
      const inn = validInn(knownById.get(`${scope}:${id}`));
      if (inn) inns.add(inn);
    });
    if (inns.size > 1) return {ids: [Number(supplier.id)].filter(Boolean), canonicalId: Number(supplier.id), explicit: false};
    return {
      ids,
      canonicalId,
      explicit: (explicitIds.length > 0 || explicitCanonicalId > 0) && ids.length > 1,
    };
  };

  const orderedSuppliers = [...(suppliers || [])].sort((left, right) => {
    const leftRelation = relationInfo(left);
    const rightRelation = relationInfo(right);
    const leftCanonical = Number(left?.id) === leftRelation.canonicalId ? 0 : 1;
    const rightCanonical = Number(right?.id) === rightRelation.canonicalId ? 0 : 1;
    return leftCanonical - rightCanonical;
  });

  orderedSuppliers.forEach(supplier => {
    const identityKeys = supplierIdentityKeys(supplier);
    const nameKey = normalizeSupplierNameKey(supplier?.name || supplier?.supplierName || '');
    const scope = supplierCompanyKey(supplier);
    const fallbackKey = scope + ':' + (supplier?.id ? 'id:' + supplier.id : 'row:' + groups.size);
    const relation = relationInfo(supplier);
    const relationKey = relation.ids.length > 1 ? scope + ':relation:' + relation.canonicalId : '';
    const existingRelationKey = relationKey ? keyIndex.get(relationKey) : '';
    const identityKey = supplierGroupingIdentity(supplier);
    const existingIdentityKey = identityKey ? keyIndex.get(identityKey) : '';
    const groupKey = existingRelationKey || existingIdentityKey || relationKey || identityKey || fallbackKey;

    if (!groups.has(groupKey)) {
      const sourceType = supplier.sourceType || supplier.source_type || '';
      const sourceDetail = supplier.sourceDetail || supplier.source_detail || '';
      groups.set(groupKey, {
        ...supplier,
        sourceType,
        sourceDetail,
        alreadyRequested: Boolean(supplier.alreadyRequested),
        aiRecommend: Boolean(supplier.aiRecommend),
        deliveriesCount: Number(supplier.deliveriesCount || 0),
        category: supplier.category || 'Прочее',
        _supplierIds: relation.ids.length ? relation.ids : [supplier.id],
        _supplierKeys: nameKey ? [nameKey] : [],
        _supplierNames: [supplier.name || supplier.supplierName || ''],
        _supplierRecordNames: [normalizeSupplierRecordName(supplier.name || supplier.supplierName || '')].filter(Boolean),
        _supplierIdentityKeys: [...identityKeys],
        _supplierUserIds: [supplier.userId || supplier.user_id].filter(Boolean).map(String),
        _supplierSourceTypes: sourceType ? [sourceType] : [],
        _supplierSourceDetails: sourceDetail ? [sourceDetail] : [],
        _canonicalSupplierId: relation.explicit ? relation.canonicalId : 0,
        _duplicateCount: relation.ids.length || 1,
      });
      if (relationKey) keyIndex.set(relationKey, groupKey);
      if (identityKey) keyIndex.set(identityKey, groupKey);
      return;
    }

    const group = groups.get(groupKey);
    if (relationKey) keyIndex.set(relationKey, groupKey);
    const isServerCanonical = relation.explicit && Number(supplier.id) === relation.canonicalId;
    if (isServerCanonical && Number(group.id) !== Number(supplier.id)) {
      group.id = supplier.id;
      group.name = supplier.name || group.name;
      group.phone = supplier.phone || group.phone;
      group.email = supplier.email || group.email;
      group.inn = supplier.inn || group.inn;
      group.kpp = supplier.kpp || group.kpp;
      group.ogrn = supplier.ogrn || group.ogrn;
    }
    group._supplierIds = Array.from(new Set([
      ...group._supplierIds,
      ...relation.ids,
      supplier.id,
    ].map(id => Number(id)).filter(Boolean))).sort((a, b) => a - b);
    group._supplierNames.push(supplier.name || supplier.supplierName || '');
    const userId = supplier.userId || supplier.user_id;
    if (userId && !group._supplierUserIds.includes(String(userId))) group._supplierUserIds.push(String(userId));
    const supplierRecordName = normalizeSupplierRecordName(supplier.name || supplier.supplierName || '');
    if (supplierRecordName && !group._supplierRecordNames.includes(supplierRecordName)) {
      group._supplierRecordNames.push(supplierRecordName);
    }
    group._duplicateCount = group._supplierIds.length;
    const sourceType = supplier.sourceType || supplier.source_type || '';
    const sourceDetail = supplier.sourceDetail || supplier.source_detail || '';
    if (sourceType && !group._supplierSourceTypes.includes(sourceType)) group._supplierSourceTypes.push(sourceType);
    if (sourceDetail && !group._supplierSourceDetails.includes(sourceDetail)) group._supplierSourceDetails.push(sourceDetail);
    if (nameKey && !group._supplierKeys.includes(nameKey)) group._supplierKeys.push(nameKey);
    identityKeys.forEach(key => {
      if (!group._supplierIdentityKeys.includes(key)) group._supplierIdentityKeys.push(key);
    });
    if (identityKey) keyIndex.set(identityKey, groupKey);

    if (!group._canonicalSupplierId && relation.explicit && relation.canonicalId) {
      group._canonicalSupplierId = relation.canonicalId;
    }
    if (
      !group._canonicalSupplierId
      && (!group.name || String(supplier.name || '').length > String(group.name || '').length)
    ) group.name = supplier.name;
    if (!group.phone && supplier.phone) group.phone = supplier.phone;
    if (!group.email && supplier.email) group.email = supplier.email;
    if (!group.inn && supplier.inn) group.inn = supplier.inn;
    if (!group.kpp && supplier.kpp) group.kpp = supplier.kpp;
    if (!group.ogrn && supplier.ogrn) group.ogrn = supplier.ogrn;
    if (!group.specialization && supplier.specialization) group.specialization = supplier.specialization;
    if ((!group.category || group.category === 'Прочее') && supplier.category) group.category = supplier.category;
    if (!group.status && supplier.status) group.status = supplier.status;
    if (!group.sourceType && sourceType) group.sourceType = sourceType;
    if (!group.sourceDetail && sourceDetail) group.sourceDetail = sourceDetail;
    group.rating = Math.max(Number(group.rating || 0), Number(supplier.rating || 0));
    group.deliveriesCount = Math.max(Number(group.deliveriesCount || 0), Number(supplier.deliveriesCount || 0));
    group.alreadyRequested = Boolean(group.alreadyRequested || supplier.alreadyRequested);
    group.aiRecommend = Boolean(group.aiRecommend || supplier.aiRecommend);
  });

  return Array.from(groups.values()).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'));
};


// A shared contact may now match more than one visible firm. Preserve exact
// linked-account choice first; do not make an arbitrary weak match.
export const pickSupplierAccountGroup = (groups, currentUserId, matchesWeakIdentity) => {
  const id = String(currentUserId || '');
  const linked = group => (group?._supplierUserIds || [group?.userId || group?.user_id]).filter(Boolean).map(String);
  const exact = id ? groups.filter(group => linked(group).includes(id)) : [];
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const candidates = groups.filter(group => !id || linked(group).length === 0);
  const possible = candidates.filter(matchesWeakIdentity);
  if (possible.length) return possible.length === 1 ? possible[0] : null;
  return groups.length === 1 && candidates.length === 1 ? candidates[0] : null;
};

// Company catalogs may contain the canonical card plus archived source rows.
// Only the server's reciprocal, company-scoped relationship may collapse them;
// equal legal keys/contact details are candidates for review, not a merge.
export const groupCompanySuppliers = (suppliers = []) => {
  const key = row => `${row.companyId}:${row.id}`;
  const byId = new Map(suppliers.map(row => [key(row), row]));
  const groups = new Map();
  const relationInns = new Map();
  suppliers.forEach(row => {
    const relationKey = `${row.companyId}:${Number(row.canonicalSupplierId || row.id)}`;
    if (!relationInns.has(relationKey)) relationInns.set(relationKey, new Set());
    if (validInn(row)) relationInns.get(relationKey).add(validInn(row));
  });
  suppliers.forEach(row => {
    const canonicalId = Number(row.canonicalSupplierId || row.id);
    const target = byId.get(`${row.companyId}:${canonicalId}`);
    const related = (row.relatedSupplierIds || []).map(Number);
    const targetRelated = (target?.relatedSupplierIds || []).map(Number);
    const verified = Number(row.companyId) > 0 && target
      && !distinctSupplierInn(row, target)
      && (relationInns.get(`${row.companyId}:${canonicalId}`)?.size || 0) <= 1
      && Number(target.canonicalSupplierId || target.id) === Number(target.id)
      && (canonicalId === Number(row.id)
        || (related.includes(canonicalId) && targetRelated.includes(Number(row.id))));
    const canonical = verified ? target : row;
    const groupKey = key(canonical);
    if (!groups.has(groupKey)) groups.set(groupKey, { canonical, rows: [] });
    groups.get(groupKey).rows.push(row);
  });
  return Array.from(groups.values()).map(({canonical, rows}) => {
    const ids = Array.from(new Set(rows.map(row => Number(row.id)))).sort((a, b) => a - b);
    const [group] = groupSuppliers(rows.map(row => ({
      ...row, canonicalSupplierId: canonical.id, relatedSupplierIds: ids,
    })));
    // Keep editable company fields/version from the actual canonical row.
    // Historical source contacts, ratings and bank details must not overwrite it.
    return { ...group, ...canonical, _supplierIds: ids, _duplicateCount: ids.length,
      _canonicalSupplierId: canonical.id, _companyScoped: true };
  }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'));
};

export const invoiceSupplierOptions = (suppliers, counterparties, companyId) => {
  const ownerId = Number(companyId) || 0;
  const ownCompany = (row) => {
    const owner = Number(row?.companyId || row?.company_id || 0);
    return !owner || !ownerId || owner === ownerId;
  };
  const cards = [
    ...(suppliers || []).filter(row => row && (row.name || row.supplierName) && ownCompany(row)),
    ...(counterparties || []).filter(row => row && row.name && ownCompany(row)).map(row => ({
      ...row,
      sourceType: row.sourceType || row.source_type || 'counterparty',
    })),
  ];
  return groupSuppliers(cards);
};
