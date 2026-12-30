import { SupplierSignupReview } from '../features/supply/SupplierSignupRequests';
import SubmitButton from './common/SubmitButton';
import React from 'react';
import { receiptHistoryLinks } from '../features/supply/receiptHistory';
import SupplierCardDetails from '../features/supply/SupplierCardDetails';
import SupplierMergeDialog from '../features/supply/SupplierMergeDialog';
import { Check, ChevronDown, ChevronUp, Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { API } from '../api';
import { createSupplierForm, createSupplierInviteForm } from '../features/supply/supplyInitialForms';
import DocumentRecognitionPanel from './DocumentRecognitionPanel';
import {
  SOURCE_FILTERS,
  SUPPLIER_SOURCE_META,
  groupSuppliers,
  groupCompanySuppliers,
  hasSupplierLegalIdentity,
  normalizeSupplierNameKey,
  sourceMeta,
  supplierNameDuplicateReason,
  supplierMatchesRecord,
  supplierReviewInfo,
  supplierSourceInfo,
  warehouseInvoiceDocumentKey,
} from '../utils/supplierUtils';
import { formatRuDate } from '../utils/ruDate';
import { formatRub, roundKopecks } from '../utils/formatMoney';

const toNumber = value => {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
};

// Internal invoice responses may carry only one inferred deliveryId even if
// a quote has several shipments. Use the complete persisted chain instead of
// guessing by supplier name, request alone or the most recent shipment.
const documentChain = row => {
  const ids = [
    row.companyId ?? row.company_id, row.supplierId ?? row.supplier_id,
    row.offerId ?? row.offer_id, row.requestId ?? row.request_id,
  ].map(Number);
  return ids.every(id => Number.isSafeInteger(id) && id > 0) ? ids.join(':') : null;
};

const billedDeliveries = (allBills, countedBills, deliveries) => {
  const billsByChain = new Map();
  const deliveriesByChain = new Map();
  const counted = new Set(countedBills);
  for (const bill of allBills) {
    if (!bill.status || ['Черновик', 'Аннулирован'].includes(bill.status)) continue;
    const key = documentChain(bill);
    if (key) billsByChain.set(key, [...(billsByChain.get(key) || []), bill]);
  }
  for (const delivery of deliveries) {
    const key = documentChain(delivery);
    if (key) deliveriesByChain.set(key, [...(deliveriesByChain.get(key) || []), delivery]);
  }
  const covered = new Set();
  let needsReview = false;
  for (const [key, rows] of deliveriesByChain) {
    const bills = billsByChain.get(key) || [];
    if (!bills.some(bill => counted.has(bill))) continue;
    const shipmentTotal = rows.reduce((sum, row) => sum + roundKopecks(toNumber(row.totalPrice ?? row.total_price)), 0);
    const bill = bills[0];
    const billAmount = roundKopecks(toNumber(bill.amount ?? bill.totalAmount ?? bill.total_amount));
    // Several bills or a bill smaller than its shipments are not a proven
    // overlap. Preserve these rows in the displayed amount and flag review.
    if (bills.length !== 1 || billAmount <= 0 || roundKopecks(shipmentTotal) > billAmount) {
      needsReview = true;
      continue;
    }
    rows.forEach(row => covered.add(row));
  }
  return { covered, needsReview };
};

const formatMoney = value => formatRub(toNumber(value));

// Accept pasted INNs with whitespace, but never turn arbitrary text into an identity.
const compactInn = value => {
  const raw = String(value ?? '').trim();
  return /^\d+(?:\s+\d+)*$/.test(raw) ? raw.replace(/\s/g, '') : '';
};
const fullInn = value => {
  const digits = compactInn(value);
  return [10, 12].includes(digits.length) ? digits : '';
};
const supplierInn = supplier => fullInn(supplier?.inn || supplier?.supplierInn || supplier?.supplier_inn);
const supplierCompany = supplier => Number(supplier?.companyId ?? supplier?.company_id) || 0;

// Preserve the calendar day printed on the document regardless of device time zone.
const formatShortDate = value => formatRuDate(value) || 'без даты';

const itemName = item => item?.materialName || item?.material_name || item?.name || '';

const invoiceItemsTotal = invoice => (invoice?.items || []).reduce((sum, item) => {
  const line = toNumber(item.lineTotal || item.line_total);
  return sum + (line > 0 ? line : toNumber(item.quantity) * toNumber(item.price));
}, 0);

const compactText = value => String(value || '')
  .toLowerCase()
  .replace(/ё/g, 'е')
  .replace(/\s+/g, ' ')
  .trim();

const dedupeByDocumentKey = (rows, keyFn) => {
  const seen = new Map();
  const duplicates = [];
  (rows || []).forEach(row => {
    const key = keyFn(row);
    if (!key || !seen.has(key)) {
      seen.set(key || 'id:' + (row?.id || seen.size), row);
      return;
    }
    duplicates.push(row);
  });
  return { rows: Array.from(seen.values()), duplicates };
};

const supplierInvoiceKey = invoice => {
  const warehouseId = invoice?.warehouseInvoiceId || invoice?.warehouse_invoice_id;
  if (warehouseId) return 'supplier-warehouse:' + warehouseId;
  const number = compactText(invoice?.invoiceNumber || invoice?.invoice_number || invoice?.number);
  const date = String(invoice?.invoiceDate || invoice?.invoice_date || invoice?.createdAt || '').slice(0, 10);
  const supplier = normalizeSupplierNameKey(invoice?.supplierName || invoice?.supplier_name || invoice?.supplier || '');
  const project = compactText(invoice?.projectName || invoice?.project_name || '');
  const amount = toNumber(invoice?.amount || invoice?.totalAmount || invoice?.total_amount).toFixed(2);
  if (number) return ['supplier-number', number, date, supplier, project, amount].join('|');
  if (date && supplier && amount !== '0.00') return ['supplier-content', date, supplier, project, amount, compactText(invoice?.materialName || invoice?.description)].join('|');
  return invoice?.id ? 'supplier-id:' + invoice.id : '';
};

const deliveryKey = delivery => {
  const supplier = normalizeSupplierNameKey(delivery?.supplierName || delivery?.supplier_name || delivery?.supplier || '');
  const project = compactText(delivery?.project || delivery?.projectName || delivery?.project_name || '');
  const material = compactText(delivery?.materialName || delivery?.material_name || '');
  const date = String(delivery?.receivedAt || delivery?.shippedAt || delivery?.createdAt || '').slice(0, 10);
  const qty = toNumber(delivery?.receivedQuantity || delivery?.shippedQuantity || delivery?.plannedQuantity).toFixed(4);
  if (supplier || project || material) return ['delivery', supplier, project, material, date, qty].join('|');
  return delivery?.id ? 'delivery-id:' + delivery.id : '';
};

const HISTORY_PAGE_SIZE = 8;

function SupplierHistory({documents, query, C, btnG}) {
  const [page, setPage] = React.useState(() => {
    const needle = String(query || '').trim().toLowerCase();
    const index = needle.length > 1
      ? documents.findIndex(doc => doc.title.toLowerCase().includes(needle)) : 0;
    return Math.floor(Math.max(0, index) / HISTORY_PAGE_SIZE);
  });
  if (!documents.length) return (
    <p style={{color:C.textMuted,fontSize:'12px',margin:0}}>История пока пустая. После счёта, поставки или складской накладной она появится здесь.</p>
  );
  const start = page * HISTORY_PAGE_SIZE;
  const end = Math.min(start + HISTORY_PAGE_SIZE, documents.length);
  const button = {...btnG, minHeight:44, padding:'6px 10px'};
  return (
    <section aria-label="История документов" style={{overflowWrap:'anywhere'}}>
      {documents.length > HISTORY_PAGE_SIZE && (
        <nav aria-label="Страницы истории поставщика" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:6,flexWrap:'wrap'}}>
          <button type="button" style={button} disabled={!page} onClick={() => setPage(page - 1)}>Новее</button>
          <span role="status" style={{fontSize:12,color:C.textSec}}>
            {start + 1 === end ? end : `${start + 1}–${end}`} из {documents.length}
          </span>
          <button type="button" style={button} disabled={end === documents.length} onClick={() => setPage(page + 1)}>Ранее</button>
        </nav>
      )}
      {documents.slice(start, end).map((doc, index) => (
        <div key={doc.type + doc.title + index} style={{padding:'9px 0',borderTop:index===0?'none':'1px solid '+C.border}}>
          <div style={{display:'flex',justifyContent:'space-between',gap:'8px',flexWrap:'wrap'}}>
            <b style={{color:C.text,fontSize:'12px'}}>{doc.type} · {doc.title}</b>
            <span style={{color:C.textMuted,fontSize:'11px'}}>{formatShortDate(doc.date)}</span>
          </div>
          <p style={{color:C.textSec,fontSize:'11px',margin:'3px 0 0'}}>{doc.details}</p>
        </div>
      ))}
    </section>
  );
}

function SupplySuppliersPanel({
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnGr,
  btnR,
  user,
  suppliers: suppliedSuppliers,
  companyId,
  supplierCategories,
  showForm,
  setShowForm,
  editingItem,
  setEditingItem,
  newSupplier,
  setNewSupplier,
  saveSupplier,
  deleteSupplier,
  listSearch,
  setListSearch,
  matchSearch,
  setSupplierInviteForm,
  setGeneratedInviteLink,
  setShowSupplierInviteModal,
  loadAll,
  supplierInvoices = [],
  supplierOffers = [],
  supplyDeliveries = [],
  invoices = [],
  supplierCatalog = [],
  fileSrc,
  uploadPhoto,
  supplierLinkFocus = null,
}) {
  const suppliers = React.useMemo(() => suppliedSuppliers.filter(supplier =>
    !supplier.companySupplierLinkId || companyId == null || Number(supplier.companyId) === Number(companyId)
  ), [suppliedSuppliers, companyId]);
  const [openedSupplierId, setOpenedSupplierId] = React.useState(null);
  const [sourceFilter, setSourceFilter] = React.useState('all');
  const [mergeSupplier, setMergeSupplier] = React.useState(null);
  const catalogCompanyId = companyId ?? suppliers[0]?.companyId;
  React.useEffect(() => {
    setMergeSupplier(null);
    setOpenedSupplierId(null);
    setSourceFilter('all');
  }, [catalogCompanyId]);
  const [collapsedCategories, setCollapsedCategories] = React.useState(() => new Set());
  const showSupplierMoney = !['прораб', 'кладовщик'].includes(user?.role);
  const canEditSuppliers = ['директор','зам_директора','кладовщик','снабженец','бухгалтер'].includes(user?.role || '');
  const canInviteSuppliers = ['директор','зам_директора'].includes(user?.role || '');
  const canSaveNewSupplier = Boolean(newSupplier?.name?.trim()) && hasSupplierLegalIdentity(newSupplier);
  const toggleCategory = category => {
    setCollapsedCategories(prev => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };
  const emptySupplier = createSupplierForm({
    inn:'',kpp:'',ogrn:'',legalAddress:'',actualAddress:'',bank:'',bik:'',account:'',korAccount:'',
    directorName:'',directorPosition:'',contractUrl:'',contractNumber:'',contractDate:'',licenseUrl:'',priceUrl:'',website:'',notes:''
  });
  const supplierValue = (supplier, camel, snake=camel) => supplier?.[camel] || supplier?.[snake] || '';
  const normalizeSupplierForEdit = (supplier={}) => ({
    ...emptySupplier,
    ...supplier,
    legalAddress: supplierValue(supplier, 'legalAddress', 'legal_address'),
    actualAddress: supplierValue(supplier, 'actualAddress', 'actual_address'),
    korAccount: supplierValue(supplier, 'korAccount', 'kor_account'),
    directorName: supplierValue(supplier, 'directorName', 'director_name'),
    directorPosition: supplierValue(supplier, 'directorPosition', 'director_position'),
    contractUrl: supplierValue(supplier, 'contractUrl', 'contract_url'),
    contractNumber: supplierValue(supplier, 'contractNumber', 'contract_number'),
    contractDate: String(supplierValue(supplier, 'contractDate', 'contract_date') || '').slice(0, 10),
    licenseUrl: supplierValue(supplier, 'licenseUrl', 'license_url'),
    priceUrl: supplierValue(supplier, 'priceUrl', 'price_url'),
    sourceType: supplierValue(supplier, 'sourceType', 'source_type') || 'manual',
    sourceDetail: supplierValue(supplier, 'sourceDetail', 'source_detail'),
  });
  const appendSupplierNote = (current, line) => {
    const base = String(current || '').trim();
    const addition = String(line || '').trim();
    if (!addition || base.includes(addition)) return base;
    return base ? base + '\n' + addition : addition;
  };
  const supplierPatchFromRecognition = (result, current={}) => {
    const extracted = result?.extracted || {};
    const doc = result?.suggestedCrmDocument || {};
    const contractLike = String(extracted.docType || doc.docType || '').toLowerCase().includes('договор');
    const patch = {
      inn: extracted.inn || '',
      kpp: extracted.kpp || '',
      ogrn: extracted.ogrn || '',
      legalAddress: extracted.legalAddress || '',
      bank: extracted.bank || '',
      bik: extracted.bik || '',
      account: extracted.bankAccount || '',
      korAccount: extracted.corrAccount || '',
      directorName: extracted.signerName || '',
      directorPosition: extracted.signerBasis || '',
      contractNumber: contractLike ? (extracted.number || '') : '',
      contractDate: contractLike ? (extracted.docDate || '') : '',
      contractUrl: contractLike ? (result?.fileUrl || '') : '',
      specialization: extracted.workType || '',
    };
    if (extracted.counterpartyName && !current.name) patch.name = extracted.counterpartyName;
    if (extracted.contractSubject) patch.notes = appendSupplierNote(current.notes, 'Предмет договора: ' + extracted.contractSubject);
    return Object.fromEntries(Object.entries(patch).filter(([, value]) => value));
  };
  const applySupplierRecognition = (result) => {
    setNewSupplier(prev => ({...prev, ...supplierPatchFromRecognition(result, prev)}));
  };
  const createSupplierDocumentFromRecognition = async (docPatch, result) => {
    const supplierId = editingItem?.id || newSupplier?.id;
    if (!supplierId) return alert('Сначала сохраните поставщика, затем добавьте документ');
    const extracted = result?.extracted || {};
    const payload = {
      supplierId,
      docType: docPatch.docType || extracted.docType || 'Другое',
      title: docPatch.title || extracted.documentTitle || 'Распознанный документ',
      fileUrl: docPatch.fileUrl || result?.fileUrl || '',
      status: 'На проверке',
      signedAt: extracted.docDate || '',
      notes: docPatch.notes || (extracted.contractSubject ? 'Предмет договора: ' + extracted.contractSubject : ''),
      uploadedBy: user?.name || '',
    };
    const res = await fetch(API + '/supplier-documents', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return alert(data.detail || 'Не удалось добавить документ поставщика');
    }
    await loadAll();
  };

  const supplierGroups = React.useMemo(() => suppliers.some(s => s.companySupplierLinkId)
    ? groupCompanySuppliers(suppliers) : groupSuppliers(suppliers), [suppliers]);

  // A merged card may inherit an INN from a historical source. Match only
  // rows already present in this catalog, never request another company's data.
  const innsBySupplier = React.useMemo(() => {
    const rowsByKey = new Map(suppliers.map(row => [`${supplierCompany(row)}:${row.id}`, row]));
    const map = new Map();
    supplierGroups.forEach(group => {
      const owner = supplierCompany(group);
      if (catalogCompanyId != null && owner && owner !== Number(catalogCompanyId)) return;
      const keys = (group._supplierIds || [group.id]).map(id => `${owner}:${id}`);
      const inns = new Set([supplierInn(group), ...keys.map(key => supplierInn(rowsByKey.get(key)))].filter(Boolean));
      map.set(group, [...inns]);
    });
    return map;
  }, [suppliers, supplierGroups, catalogCompanyId]);
  const formInn = fullInn(newSupplier?.inn);
  const existingInnCards = !editingItem && formInn
    ? supplierGroups.filter(supplier => innsBySupplier.get(supplier)?.includes(formInn))
    : [];
  const showExistingInnCard = supplier => {
    setSourceFilter('all');
    setListSearch(formInn);
    setOpenedSupplierId(supplier.id);
    setCollapsedCategories(prev => {
      const next = new Set(prev);
      next.delete(supplier.category || 'Прочее');
      return next;
    });
  };

  React.useEffect(() => {
    setOpenedSupplierId(previous => {
      if (previous == null) return null;
      const group = supplierGroups.find(supplier => (supplier._supplierIds || [supplier.id]).map(Number).includes(Number(previous)));
      return group?.id ?? null;
    });
  }, [supplierGroups]);

  React.useEffect(() => {
    if (supplierLinkFocus?.companyId != null && Number(supplierLinkFocus.companyId) !== Number(catalogCompanyId)) return;
    const focusedId=Number(supplierLinkFocus?.supplierId || 0);
    if(!focusedId)return;
    const group=supplierGroups.find(s => Number(s.id)===focusedId ||
      (s._supplierIds || []).some(id=>Number(id)===focusedId));
    if(!group)return;
    setSourceFilter('all');
    setOpenedSupplierId(group.id);
    setCollapsedCategories(prev => {
      const next=new Set(prev);next.delete(group.category || 'Прочее');return next;
    });
  },[supplierLinkFocus,supplierGroups,catalogCompanyId]);

  const categories = React.useMemo(() => {
    const seen = new Set();
    return [...(supplierCategories || []), ...supplierGroups.map(supplier => supplier.category || 'Прочее')]
      .filter(category => {
        const key = category || 'Прочее';
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [supplierCategories, supplierGroups]);

  const receiptLinks = React.useMemo(() =>
    receiptHistoryLinks(invoices, catalogCompanyId), [invoices, catalogCompanyId]);

  const supplierStats = React.useCallback(supplier => {
    const rawLinkedInvoices = (invoices || []).filter(invoice => supplierMatchesRecord(supplier, invoice));
    const rawLinkedSupplierInvoices = (supplierInvoices || []).filter(invoice => supplierMatchesRecord(supplier, invoice));
    const rawLinkedDeliveries = (supplyDeliveries || []).filter(delivery => supplierMatchesRecord(supplier, delivery));
    // Separate persisted documents remain separate even when their printed
    // fields coincide. Only repeated occurrences of the same ID are duplicates.
    const documentKey = legacyKey => row => supplier._companyScoped && row.id != null
      ? 'id:' + row.id : legacyKey(row);
    const invoiceDedupe = dedupeByDocumentKey(rawLinkedInvoices, documentKey(warehouseInvoiceDocumentKey));
    const supplierInvoiceDedupe = dedupeByDocumentKey(rawLinkedSupplierInvoices, documentKey(supplierInvoiceKey));
    const deliveryDedupe = dedupeByDocumentKey(rawLinkedDeliveries, documentKey(deliveryKey));
    const linkedInvoices = invoiceDedupe.rows;
    const historyInvoices = supplier._companyScoped && supplierCompany(supplier) === Number(catalogCompanyId)
      ? linkedInvoices.concat(supplier._supplierIds.flatMap(id => receiptLinks.get(String(id)) || []))
      : linkedInvoices;
    const linkedSupplierInvoices = supplierInvoiceDedupe.rows;
    const linkedDeliveries = deliveryDedupe.rows;
    const linkedOffers = (supplierOffers || []).filter(offer => supplier._companyScoped
      ? supplierMatchesRecord(supplier, offer)
      : (supplier._supplierIds || []).map(String).includes(String(offer.supplierId || offer.supplier_id || '')));
    const linkedCatalog = (supplierCatalog || []).filter(item => supplierMatchesRecord(supplier, item));
    const materialNames = new Set();

    linkedInvoices.forEach(invoice => (invoice.items || []).forEach(item => {
      const name = itemName(item);
      if (name) materialNames.add(name);
    }));
    linkedSupplierInvoices.forEach(invoice => {
      if (invoice.materialName) materialNames.add(invoice.materialName);
      if (invoice.description) materialNames.add(invoice.description);
    });
    linkedDeliveries.forEach(delivery => {
      if (delivery.materialName) materialNames.add(delivery.materialName);
    });
    linkedCatalog.forEach(item => {
      if (item.materialName) materialNames.add(item.materialName);
    });

    const countedWarehouseIds = new Set(linkedInvoices.map(invoice => String(invoice.id || '')).filter(Boolean));
    const countedDeliveryIds = new Set(linkedInvoices.map(invoice => String(invoice.supplyDeliveryId || invoice.supply_delivery_id || '')).filter(Boolean));
    const warehouseTotal = linkedInvoices.reduce((sum, invoice) => sum + (toNumber(invoice.totalWithVat) || invoiceItemsTotal(invoice)), 0);
    const countedSupplierInvoices = linkedSupplierInvoices
      .filter(invoice => !countedWarehouseIds.has(String(invoice.warehouseInvoiceId || invoice.warehouse_invoice_id || '')));
    const supplierInvoiceTotal = countedSupplierInvoices
      .reduce((sum, invoice) => sum + toNumber(invoice.amount || invoice.totalAmount), 0);
    const standaloneDeliveries = linkedDeliveries
      .filter(delivery => !countedDeliveryIds.has(String(delivery.id || '')));
    const { covered, needsReview } = billedDeliveries(linkedSupplierInvoices, countedSupplierInvoices, standaloneDeliveries);
    const deliveriesTotal = standaloneDeliveries
      .filter(delivery => !covered.has(delivery))
      .reduce((sum, delivery) => sum + toNumber(delivery.totalPrice ?? delivery.total_price), 0);
    const allDates = [
      ...historyInvoices.map(invoice => invoice.date || invoice.createdAt),
      ...linkedSupplierInvoices.map(invoice => invoice.invoiceDate || invoice.createdAt),
      ...linkedDeliveries.map(delivery => delivery.receivedAt || delivery.shippedAt || delivery.createdAt),
    ].filter(Boolean).sort();
    const materials = Array.from(materialNames).filter(Boolean);
    const recent = [
      ...historyInvoices.map(invoice => ({
        type: 'Складская накладная',
        title: '№ ' + (invoice.number || invoice.id || 'без номера'),
        date: invoice.date || invoice.createdAt,
        details: [
          invoice.project || invoice.location || 'без объекта',
          supplier._companyScoped && !invoice.supplierId && !invoice.supplier_id && 'по счёту поставщика',
          showSupplierMoney && formatMoney(invoice.totalWithVat || invoiceItemsTotal(invoice)),
        ].filter(Boolean).join(' · '),
      })),
      ...linkedSupplierInvoices.map(invoice => ({
        type: 'Счёт поставщика',
        title: '№ ' + (invoice.invoiceNumber || invoice.id || 'без номера'),
        date: invoice.invoiceDate || invoice.createdAt,
        details: !showSupplierMoney ? (invoice.projectName || 'без объекта') : (invoice.projectName || 'без объекта') + ' · ' + formatMoney(invoice.amount || invoice.totalAmount) + ' · ' + (invoice.status || 'статус не указан'),
      })),
      ...linkedDeliveries.map(delivery => ({
        type: 'Поставка',
        title: delivery.materialName || 'материал не указан',
        date: delivery.receivedAt || delivery.shippedAt || delivery.createdAt,
        details: (delivery.project || 'без объекта') + ' · ' + (delivery.receivedQuantity || delivery.shippedQuantity || delivery.plannedQuantity || 0) + ' ' + (delivery.unit || '') + ' · ' + (delivery.status || 'статус не указан'),
      })),
    ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    return {
      warehouseInvoices: linkedInvoices,
      receiptCount: historyInvoices.length,
      supplierInvoices: linkedSupplierInvoices,
      deliveries: linkedDeliveries,
      documentCount: historyInvoices.length + linkedSupplierInvoices.length + linkedDeliveries.length,
      duplicateDocumentsCount: invoiceDedupe.duplicates.length + supplierInvoiceDedupe.duplicates.length + deliveryDedupe.duplicates.length,
      offers: linkedOffers,
      catalog: linkedCatalog,
      materials,
      recent,
      total: showSupplierMoney ? warehouseTotal + supplierInvoiceTotal + deliveriesTotal : 0,
      totalNeedsReview: showSupplierMoney && needsReview,
      lastDate: allDates.length ? allDates[allDates.length - 1] : '',
      searchText: [
        ...materials,
        ...historyInvoices.map(invoice => invoice.number),
        ...linkedSupplierInvoices.map(invoice => invoice.invoiceNumber),
        ...linkedDeliveries.map(delivery => delivery.project),
        ...linkedCatalog.map(item => item.materialName),
      ].join(' '),
    };
  }, [invoices, supplierInvoices, supplyDeliveries, supplierOffers, supplierCatalog, showSupplierMoney, receiptLinks, catalogCompanyId]);

  const supplierStatsById = React.useMemo(() => {
    const statsById = new Map();
    supplierGroups.forEach(supplier => {
      statsById.set(supplier.id, supplierStats(supplier));
    });
    return statsById;
  }, [supplierGroups, supplierStats]);

  const supplierRows = React.useMemo(() => (
    supplierGroups.map(supplier => {
      const stats = supplierStatsById.get(supplier.id) || {};
      return {
        supplier,
        stats,
        sourceInfo: supplierSourceInfo(supplier, stats),
      };
    })
  ), [supplierGroups, supplierStatsById]);

  const possibleDuplicateRowsById = React.useMemo(() => {
    const map = new Map();
    supplierRows.forEach(row => {
      const ownIds = new Set((row.supplier._supplierIds || [row.supplier.id]).map(id => String(id)));
      const candidates = supplierRows
        .filter(candidate => {
          if ((candidate.supplier._supplierIds || [candidate.supplier.id]).some(id => ownIds.has(String(id)))) return false;
          return Boolean(supplierNameDuplicateReason(row.supplier, candidate.supplier));
        })
        .slice(0, 5)
        .map(candidate => ({
          ...candidate,
          reason: supplierNameDuplicateReason(row.supplier, candidate.supplier),
        }));
      if (candidates.length > 0) map.set(row.supplier.id, candidates);
    });
    return map;
  }, [supplierRows]);

  const supplierRowsByCategory = React.useMemo(() => {
    const byCategory = new Map(categories.map(category => [category, []]));
    supplierRows.forEach(row => {
      const { supplier, stats, sourceInfo } = row;
      const possibleDuplicates = possibleDuplicateRowsById.get(supplier.id) || [];
      const reviewInfo = supplierReviewInfo(supplier, stats, possibleDuplicates);
      const category = supplier.category || 'Прочее';
      const sourceOk = (
        sourceFilter === 'all'
        || (sourceFilter === 'needs_review' && reviewInfo.needsReview)
        || sourceInfo.filterTypes.includes(sourceFilter)
        || (sourceFilter === 'site' && sourceInfo.filterTypes.includes('crm'))
        || (sourceFilter === 'warehouse_invoice' && sourceInfo.filterTypes.includes('max_invoice'))
      );
      if (!sourceOk) return;
      const innQuery = compactInn(listSearch);
      const innMatch = Boolean(innQuery && innsBySupplier.get(supplier)?.some(inn => inn.includes(innQuery)));
      if (!innMatch && !matchSearch(listSearch, supplier.name, supplier.specialization, supplier.phone, supplier.email, sourceInfo.label, sourceInfo.detail, stats.searchText, ...(innsBySupplier.get(supplier) || []))) return;
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(row);
    });
    return byCategory;
  }, [categories, supplierRows, possibleDuplicateRowsById, sourceFilter, listSearch, matchSearch, innsBySupplier]);

  const sourceSummary = React.useMemo(() => {
    const initial = Object.fromEntries(SOURCE_FILTERS.map(filter => [filter.id, 0]));
    supplierRows.forEach(({supplier, stats, sourceInfo}) => {
      initial.all += 1;
      new Set(sourceInfo.filterTypes).forEach(type => {
        if (initial[type] !== undefined) initial[type] += 1;
        if (type === 'max_invoice' && initial.warehouse_invoice !== undefined) initial.warehouse_invoice += 1;
      });
      const possibleDuplicates = possibleDuplicateRowsById.get(supplier.id) || [];
      if (supplierReviewInfo(supplier, stats, possibleDuplicates).needsReview) {
        initial.needs_review += 1;
      }
    });
    return initial;
  }, [supplierRows, possibleDuplicateRowsById]);

  const openInvite = () => {
    if (!canInviteSuppliers) return;
    setSupplierInviteForm(createSupplierInviteForm());
    setGeneratedInviteLink(null);
    setShowSupplierInviteModal(true);
  };

  const openManualForm = () => {
    setShowForm(!showForm);
    setEditingItem(null);
    setNewSupplier(createSupplierForm(emptySupplier));
  };

  const editSupplier = (supplier, event) => {
    event?.stopPropagation();
    setEditingItem(supplier);
    setNewSupplier(normalizeSupplierForEdit(supplier));
    setShowForm(true);
  };

  const updateRating = async (supplier, rating, event) => {
    event?.stopPropagation();
    if (!canEditSuppliers) return;
    const response = await fetch(API+'/suppliers/'+supplier.id,{
      method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({rating,companyId:supplier.companyId,relationshipVersion:supplier.relationshipVersion}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { alert(data.detail || 'Не удалось изменить рейтинг'); return; }
    await loadAll();
  };

  const handleDeleteSupplier = (supplier, event) => {
    event?.stopPropagation();
    deleteSupplier(supplier);
  };

  return (
    <div>
      {['system_owner','platform_admin'].includes(user?.role)&&<p style={{color:C.textSec}}>
        Подключение кабинета и проверка истории: Администратор → Организации → Участники и доступ → Поставщики.
      </p>}
      {canInviteSuppliers && companyId && <SupplierSignupReview key={user.id+':'+companyId} API={API} companyId={companyId} loadAll={loadAll}/>}
      {mergeSupplier && <SupplierMergeDialog key={String(mergeSupplier.companyId)+'-'+mergeSupplier.id} supplier={mergeSupplier} suppliers={suppliers} API={API} C={C} loadAll={loadAll} onClose={()=>setMergeSupplier(null)}/>}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',gap:'8px',flexWrap:'wrap'}}>
        <div>
          <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>🚚 Поставщики</b>
          <p style={{color:C.textSec,fontSize:'11px',margin:'2px 0 0'}}>Каталог выбранной компании. Контакты, рейтинг, договор и заметки сохраняются только для неё.</p>
        </div>
        {canEditSuppliers&&(
          <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
            {canInviteSuppliers && <button onClick={openInvite} style={btnGr}><Plus size={14}/>🔗 Пригласить по ссылке</button>}
            <button onClick={openManualForm} style={btnO}><Plus size={14}/>Добавить вручную</button>
          </div>
        )}
      </div>

      {showForm&&canEditSuppliers&&(
        <div style={{...card,padding:'20px',marginBottom:'16px'}}>
          {editingItem?.identityReadOnly && <p style={{color:C.textSec,fontSize:'12px'}}>Общие реквизиты ведёт поставщик или администратор платформы. Здесь можно изменить контакты и условия работы вашей компании.</p>}
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:'10px'}}>
            <input placeholder="Название *" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.name} onChange={e=>setNewSupplier({...newSupplier,name:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Телефон" value={newSupplier.phone} onChange={e=>setNewSupplier({...newSupplier,phone:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Email" value={newSupplier.email} onChange={e=>setNewSupplier({...newSupplier,email:e.target.value})} style={{...inp,marginBottom:0}}/>
            <select value={newSupplier.category} onChange={e=>setNewSupplier({...newSupplier,category:e.target.value})} style={{...inp,marginBottom:0}}>
              {supplierCategories.map(category=><option key={category}>{category}</option>)}
            </select>
            <input placeholder="Специализация" value={newSupplier.specialization} onChange={e=>setNewSupplier({...newSupplier,specialization:e.target.value})} style={{...inp,marginBottom:0}}/>
            <select value={newSupplier.status} onChange={e=>setNewSupplier({...newSupplier,status:e.target.value})} style={{...inp,marginBottom:0}}>
              {['Активный','Неактивный','Заблокирован','На проверке','Нужно уточнение'].map(status=><option key={status}>{status}</option>)}
            </select>
            <select value={newSupplier.sourceType || 'manual'} onChange={e=>setNewSupplier({...newSupplier,sourceType:e.target.value})} style={{...inp,marginBottom:0}}>
              {Object.entries(SUPPLIER_SOURCE_META).map(([value, meta])=><option key={value} value={value}>{meta.label}</option>)}
            </select>
            <input placeholder="Детали источника" value={newSupplier.sourceDetail || ''} onChange={e=>setNewSupplier({...newSupplier,sourceDetail:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="ИНН (10 или 12 цифр) *" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.inn || ''} onChange={e=>setNewSupplier({...newSupplier,inn:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="КПП" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.kpp || ''} onChange={e=>setNewSupplier({...newSupplier,kpp:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="ОГРН / ОГРНИП (13 или 15 цифр) *" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.ogrn || ''} onChange={e=>setNewSupplier({...newSupplier,ogrn:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Банк" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.bank || ''} onChange={e=>setNewSupplier({...newSupplier,bank:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="БИК" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.bik || ''} onChange={e=>setNewSupplier({...newSupplier,bik:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Расчетный счет" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.account || ''} onChange={e=>setNewSupplier({...newSupplier,account:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Корр. счет" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.korAccount || ''} onChange={e=>setNewSupplier({...newSupplier,korAccount:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Подписант / директор" readOnly={!canInviteSuppliers} value={newSupplier.directorName || ''} onChange={e=>setNewSupplier({...newSupplier,directorName:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Основание / должность" readOnly={!canInviteSuppliers} value={newSupplier.directorPosition || ''} onChange={e=>setNewSupplier({...newSupplier,directorPosition:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder="Номер договора" value={newSupplier.contractNumber || ''} onChange={e=>setNewSupplier({...newSupplier,contractNumber:e.target.value})} style={{...inp,marginBottom:0}}/>
            <label className="form-date"><span>Дата договора · дд.мм.гггг</span><input title="Дата договора · ДД.ММ.ГГГГ" aria-label="Дата договора" type="date" value={newSupplier.contractDate || ''} onChange={e=>setNewSupplier({...newSupplier,contractDate:e.target.value})} style={{...inp,marginBottom:0}}/></label>
            <input placeholder="Юридический адрес" readOnly={Boolean(editingItem?.identityReadOnly)} value={newSupplier.legalAddress || ''} onChange={e=>setNewSupplier({...newSupplier,legalAddress:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'1 / -1'}}/>
            <input aria-label="Условия оплаты" placeholder="Условия оплаты" value={newSupplier.paymentTerms || ''} onChange={e=>setNewSupplier({...newSupplier,paymentTerms:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input aria-label="Условия поставки" placeholder="Условия поставки" value={newSupplier.deliveryTerms || ''} onChange={e=>setNewSupplier({...newSupplier,deliveryTerms:e.target.value})} style={{...inp,marginBottom:0}}/>
            <textarea placeholder="Примечания / предмет договора" value={newSupplier.notes || ''} onChange={e=>setNewSupplier({...newSupplier,notes:e.target.value})} style={{...inp,marginBottom:0,gridColumn:'1 / -1',minHeight:'64px',resize:'vertical'}}/>
          </div>
          {existingInnCards.length > 0 && (
            <div role="status" style={{marginTop:'12px',padding:'10px',border:'1px solid '+C.warningBorder,borderRadius:'8px',color:C.text,backgroundColor:C.warningLight,overflowWrap:'anywhere'}}>
              <b>В реестре уже есть поставщик с ИНН {formInn}.</b>
              <p style={{margin:'4px 0 8px',fontSize:'12px'}}>Проверьте существующую карточку перед добавлением. Введённые данные формы сохранятся.</p>
              {existingInnCards.map(supplier => (
                <button key={`${supplierCompany(supplier)}:${supplier.id}`} type="button" onClick={()=>showExistingInnCard(supplier)} style={{...btnG,minHeight:36,maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere',margin:'0 6px 6px 0'}}>
                  Показать карточку: {supplier.name}
                </button>
              ))}
            </div>
          )}
          <DocumentRecognitionPanel
            C={C}
            card={card}
            inp={inp}
            btnG={btnG}
            btnO={btnO}
            btnB={btnB}
            uploadPhoto={uploadPhoto}
            fileSrc={fileSrc}
            projectName={newSupplier.name || 'Поставщик'}
            context="supplier-documents"
            entityType="supplier"
            currentFields={newSupplier}
            onApplyExtracted={result => {
              if (editingItem?.identityReadOnly) {
                const patch = supplierPatchFromRecognition(result, newSupplier);
                const local = Object.fromEntries(Object.entries(patch).filter(([key]) => ['contractNumber','contractDate','contractUrl','notes','specialization'].includes(key)));
                setNewSupplier(prev => ({...prev,...local}));
              } else applySupplierRecognition(result);
            }}
            applyExtractedLabel="Заполнить поставщика"
            onCreateRecognizedDocument={editingItem?.id ? createSupplierDocumentFromRecognition : null}
            createRecognizedDocumentLabel="Добавить в документы поставщика"
          />
          <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'12px'}}>
            <SubmitButton
              onClick={saveSupplier}
              disabled={!editingItem?.id && !canSaveNewSupplier}
              style={{...btnO, opacity: !editingItem?.id && !canSaveNewSupplier ? 0.55 : 1, cursor: !editingItem?.id && !canSaveNewSupplier ? 'not-allowed' : btnO.cursor}}
            ><Check size={14}/>{editingItem?'Сохранить':'Добавить'}</SubmitButton>
            <button onClick={()=>{setShowForm(false);setEditingItem(null);}} style={btnG}><X size={14}/>Отмена</button>
          </div>
        </div>
      )}

      <div style={{position:'relative',marginBottom:'12px'}}>
        <Search size={14} style={{position:'absolute',left:'10px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
        <input placeholder='🔍 Поиск поставщика, ИНН, материала, счёта или объекта' value={listSearch} onChange={e=>setListSearch(e.target.value)} style={{...inp,marginBottom:0,paddingLeft:'32px'}}/>
      </div>

      <div style={{display:'flex',gap:'6px',flexWrap:'wrap',marginBottom:'12px'}}>
        {SOURCE_FILTERS.map(filter=>(
          <button
            key={filter.id}
            aria-pressed={sourceFilter===filter.id}
            onClick={()=>setSourceFilter(filter.id)}
            style={{minHeight:36,
              border:'1px solid '+(sourceFilter===filter.id?C.accent:C.border),
              backgroundColor:sourceFilter===filter.id?C.accentLight:C.bg,
              color:sourceFilter===filter.id?C.accent:C.textSec,
              borderRadius:'999px',
              padding:'6px 10px',
              fontSize:'11px',
              fontWeight:'700',
              cursor:'pointer'
            }}
          >
            {filter.label}
            {sourceSummary[filter.id] ? ' · ' + sourceSummary[filter.id] : ''}
          </button>
        ))}
      </div>

      {categories.map(category=>{
        const catSuppliers = supplierRowsByCategory.get(category) || [];
        if (catSuppliers.length===0) return null;
        const categoryCollapsed = collapsedCategories.has(category);
        return (
          <div key={category} style={{marginBottom:'20px'}}>
            <button onClick={()=>toggleCategory(category)} style={{width:'100%',display:'flex',alignItems:'center',gap:'8px',marginBottom:'10px',padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',border:'1.5px solid '+C.border,cursor:'pointer',textAlign:'left'}}>
              {categoryCollapsed ? <ChevronDown size={14} color={C.textSec}/> : <ChevronUp size={14} color={C.textSec}/>}
              <b style={{color:C.accent,fontSize:'13px'}}>{'🏭 '+category}</b>
              <span style={{color:C.textSec,fontSize:'12px'}}>{'('+catSuppliers.length+')'}</span>
            </button>
            {!categoryCollapsed && catSuppliers.map(({supplier, stats, sourceInfo})=>{
              const isOpen = openedSupplierId === supplier.id;
              const materialPreview = stats.materials.slice(0, 5);
              const primarySourceMeta = sourceMeta(sourceInfo.primary);
              const possibleDuplicates = possibleDuplicateRowsById.get(supplier.id) || [];
              const reviewInfo = supplierReviewInfo(supplier, stats, possibleDuplicates);
              return (
                <div key={supplier.id} onClick={()=>setOpenedSupplierId(isOpen ? null : supplier.id)} style={{...card,padding:'14px',marginBottom:'8px',marginLeft:'12px',cursor:'pointer',borderColor:isOpen?C.accent:C.border}}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap'}}>
                    <div style={{flex:'1 1 280px',minWidth:0}}>
                      <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
                        <b style={{color:C.text,fontSize:'13px',overflowWrap:'anywhere'}}>{supplier.name}</b>
                        <span title={sourceInfo.detail || sourceInfo.types.map(type => sourceMeta(type).label).join(', ')} style={{fontSize:'11px',fontWeight:'700',color:primarySourceMeta.color,padding:'2px 7px',borderRadius:'999px',backgroundColor:C.bg,border:'1px solid '+primarySourceMeta.color}}>{primarySourceMeta.label}</span>
                        {reviewInfo.needsReview && <span title={reviewInfo.reasons.join('; ')} style={{fontSize:'11px',fontWeight:'700',color:C.warning,padding:'2px 7px',borderRadius:'999px',backgroundColor:C.warningLight,border:'1px solid '+C.warningBorder}}>проверить</span>}
                        {supplier._duplicateCount > 1 && <span style={{fontSize:'11px',fontWeight:'700',color:C.warning,padding:'2px 7px',borderRadius:'999px',backgroundColor:C.warningLight,border:'1px solid '+C.warningBorder}}>{supplier._companyScoped ? 'объединено карточек: ' : 'дублей: '}{supplier._duplicateCount}</span>}
                        {possibleDuplicates.length > 0 && <span title="Похожие названия требуют проверки. Проверка кабинета находится в Администратор → Организации → Участники и доступ → Поставщики." style={{fontSize:'11px',fontWeight:'700',color:C.warning,padding:'2px 7px',borderRadius:'999px',backgroundColor:C.warningLight,border:'1px solid '+C.warningBorder}}>возможных дублей: {possibleDuplicates.length}</span>}
                        {stats.duplicateDocumentsCount > 0 && <span title="Повторные строки документов скрыты из суммы и счетчиков" style={{fontSize:'11px',fontWeight:'700',color:C.warning,padding:'2px 7px',borderRadius:'999px',backgroundColor:C.warningLight,border:'1px solid '+C.warningBorder}}>дублей документов: {stats.duplicateDocumentsCount}</span>}
                        {isOpen ? <ChevronUp size={14} color={C.textSec}/> : <ChevronDown size={14} color={C.textSec}/>}
                      </div>
                      <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{supplier.phone+(supplier.email?' · '+supplier.email:'')+(supplier.specialization?' · '+supplier.specialization:'')}</p>
                       {(innsBySupplier.get(supplier) || []).length > 0 && <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>ИНН: {innsBySupplier.get(supplier).join(', ')}</p>}
                      <div style={{display:'flex',flexWrap:'wrap',gap:'2px',marginTop:'4px'}}>
                        {[1,2,3,4,5].map(star=>(
                          <button  title={'Рейтинг '+star} type="button" aria-label={'Рейтинг '+star} key={star} aria-pressed={star===toNumber(supplier.rating)} disabled={!canEditSuppliers} style={{minWidth:36,minHeight:36,flex:'0 1 42px',background:'none',border:0,padding:0,color:star<=toNumber(supplier.rating)?'#f59e0b':'#94a3b8',fontSize:'19px',cursor:canEditSuppliers?'pointer':'default'}} onClick={event=>updateRating(supplier, star, event)}>★</button>
                        ))}
                      </div>
                    </div>

                    <div style={{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap',justifyContent:'flex-end'}}>
                      <span style={{color:C.textSec,fontSize:'11px'}}>Счета: <b style={{color:C.text}}>{stats.supplierInvoices.length}</b></span>
                      <span style={{color:C.textSec,fontSize:'11px'}}>Поставки: <b style={{color:C.text}}>{stats.deliveries.length}</b></span>
                      <span style={{color:C.textSec,fontSize:'11px'}}>Накладные: <b style={{color:C.text}}>{stats.receiptCount}</b></span>
                      <span style={{color:C.textSec,fontSize:'11px'}}>Каталог: <b style={{color:C.text}}>{stats.catalog.length}</b></span>
                      {stats.total > 0 && <span title="Складские накладные, счета и самостоятельные поставки без повторного учёта однозначно связанных строк. Не является долгом или суммой оплат." style={{fontSize:'11px',fontWeight:'700',color:stats.totalNeedsReview ? C.warning : C.success,padding:'3px 8px',borderRadius:'999px',backgroundColor:stats.totalNeedsReview ? C.warningLight : C.successLight,border:'1px solid '+(stats.totalNeedsReview ? C.warningBorder : C.successBorder)}}><span>{stats.totalNeedsReview ? 'Сумма до сверки:' : 'Сумма документов:'}</span> <b>{formatMoney(stats.total)}</b></span>}
                      {stats.totalNeedsReview && <span title="Сумма включает документы, связь которых нельзя определить однозначно. Проверьте счета и поставки." style={{fontSize:'11px',color:C.warning,fontWeight:'700'}}>Связи требуют сверки</span>}
                      {canEditSuppliers&&(
                        <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
                          {['директор','зам_директора','бухгалтер'].includes(user?.role) && <button type="button" onClick={event=>{event.stopPropagation();const ids=supplier._supplierIds || [supplier.id]; const primary=suppliers.find(item=>ids.includes(item.id) && item.hasSupplierAccount && (!item.canonicalSupplierId || item.canonicalSupplierId===item.id)) || suppliers.find(item=>item.id===supplier.id) || supplier; setMergeSupplier(primary);}} style={{...btnG,minHeight:44}}>Объединить</button>}
                          {canInviteSuppliers && supplier.hasSupplierAccount && <span>{supplier.portalInviteRequired ? 'Есть кабинет — отправьте приглашение' : 'Кабинет подключён'}</span>}
                          {canInviteSuppliers && (supplier.portalInviteRequired || !suppliers.some(item=>(supplier._supplierIds || [supplier.id]).includes(item.id) && item.hasSupplierAccount)) && <button type="button" onClick={event=>{event.stopPropagation();setSupplierInviteForm(createSupplierInviteForm({supplierId:supplier.id,presetName:supplier.name}));setGeneratedInviteLink(null);setShowSupplierInviteModal(true);}} style={{...btnB,minHeight:44}}>Пригласить</button>}
                          {canEditSuppliers && <button  title="Редактировать поставщика" aria-label="Редактировать поставщика" onClick={event=>editSupplier(supplier, event)} style={{...btnG,padding:'5px 10px'}}><Edit2 size={11}/></button>}
                          {canEditSuppliers && <button aria-label="Деактивировать поставщика" title="Деактивировать в этой компании" onClick={event=>handleDeleteSupplier(supplier, event)} style={{...btnR,padding:'5px 10px'}}><Trash2 size={11}/></button>}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{display:'flex',gap:'6px',flexWrap:'wrap',marginTop:'8px'}}>
                    {materialPreview.length > 0 ? materialPreview.map(name=>(
                      <span key={name} style={{fontSize:'11px',color:C.textSec,padding:'3px 8px',borderRadius:'999px',backgroundColor:C.bg,border:'1px solid '+C.border,maxWidth:'260px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}} title={name}>{name}</span>
                    )) : <span style={{fontSize:'11px',color:C.textMuted}}>Поставки и материалы пока не привязаны</span>}
                    {stats.materials.length > materialPreview.length && <span style={{fontSize:'11px',color:C.textMuted}}>+{stats.materials.length - materialPreview.length}</span>}
                  </div>

                  {isOpen && (
                    <div onClick={event=>event.stopPropagation()} style={{marginTop:'12px',paddingTop:'12px',borderTop:'1px solid '+C.border}}>
                      <SupplierCardDetails supplier={supplier} C={C} onEdit={canEditSuppliers ? event=>editSupplier(supplier,event) : undefined}/>
                      {reviewInfo.needsReview && (
                        <div onClick={event=>event.stopPropagation()} style={{padding:'10px',borderRadius:'8px',backgroundColor:C.warningLight,border:'1px solid '+C.warningBorder,marginBottom:'10px'}}>
                          <b style={{color:C.text,fontSize:'12px',display:'block',marginBottom:'6px'}}>⚠️ Требует ручной проверки</b>
                          <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
                            {reviewInfo.reasons.map(reason => (
                              <span key={reason} style={{fontSize:'11px',color:C.warning,padding:'3px 8px',borderRadius:'999px',backgroundColor:C.bg,border:'1px solid '+C.warningBorder}}>{reason}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:'8px',marginBottom:'10px'}}>
                        <div style={{padding:'10px',borderRadius:'8px',backgroundColor:C.bg,border:'1px solid '+C.border}}><p style={{color:C.textSec,fontSize:'11px',margin:'0 0 3px'}}>Последняя операция</p><b style={{color:C.text,fontSize:'13px'}}>{formatShortDate(stats.lastDate)}</b></div>
                        <div style={{padding:'10px',borderRadius:'8px',backgroundColor:C.bg,border:'1px solid '+C.border}}><p style={{color:C.textSec,fontSize:'11px',margin:'0 0 3px'}}>КП</p><b style={{color:C.text,fontSize:'13px'}}>{stats.offers.length}</b></div>
                        <div style={{padding:'10px',borderRadius:'8px',backgroundColor:C.bg,border:'1px solid '+C.border}}><p style={{color:C.textSec,fontSize:'11px',margin:'0 0 3px'}}>Связано документов</p><b style={{color:C.text,fontSize:'13px'}}>{stats.documentCount}</b></div>
                        {stats.duplicateDocumentsCount > 0 && <div style={{padding:'10px',borderRadius:'8px',backgroundColor:C.warningLight,border:'1px solid '+C.warningBorder}}><p style={{color:C.textSec,fontSize:'11px',margin:'0 0 3px'}}>Скрыто дублей</p><b style={{color:C.warning,fontSize:'13px'}}>{stats.duplicateDocumentsCount}</b></div>}
                      </div>
                      <p style={{color:C.textSec,fontSize:'11px',margin:'0 0 10px'}}>Источник: <b style={{color:primarySourceMeta.color}}>{primarySourceMeta.label}</b>{sourceInfo.detail ? ' · ' + sourceInfo.detail : ''}</p>
                      <SupplierHistory key={JSON.stringify([catalogCompanyId, supplier.id, listSearch, stats.recent.length])}
                        documents={stats.recent} query={listSearch} C={C} btnG={btnG}/>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}

      {supplierGroups.length===0&&<p style={{color:C.textMuted,textAlign:'center',padding:'30px'}}>Поставщиков нет</p>}
    </div>
  );
}

export default SupplySuppliersPanel;
