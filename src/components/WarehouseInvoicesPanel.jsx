import { formatRuDate } from '../utils/ruDate';
import React from 'react';
import { PackagePlus, Plus, RefreshCw, Search } from 'lucide-react';
import { API } from '../api';
import { WarehouseInvoiceCard, WarehouseInvoiceForm } from './warehouse/WarehouseInvoicesParts';
import { createMaterialTransferForm } from '../features/warehouse/warehouseInitialForms';
import { uniqueStoredProjectForName } from '../features/estimates/projectEstimateOwnership';
import { invoicePhysicalLocation, invoiceProcurementProject } from '../utils/deliveryWarehouse';
import { identifiedInvoiceLines } from '../utils/warehouseInvoiceSource';
import FormErrorNotice from './common/FormErrorNotice';

const INVOICE_VISIBLE_DESKTOP = 30;
const INVOICE_VISIBLE_MOBILE = 12;

const PACKAGING_RULE_ROLES = ['директор', 'зам_директора', 'кладовщик', 'снабженец'];

function PackagingRulesPanel({ user, suppliers, reviewItems = [], unidentifiedReviewCount = 0, C, card, inp, btnB, btnG, isMobile }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [rules, setRules] = React.useState([]);
  const [form, setForm] = React.useState({ materialName:'', supplierId:'', documentUnit:'уп', contentQuantity:'', baseUnit:'м', note:'' });
  const canManage = PACKAGING_RULE_ROLES.includes(String(user?.role || ''));
  const canPreviewHistoricalCorrection = ['директор', 'зам_директора'].includes(String(user?.role || ''));
  const [correctionPreviews, setCorrectionPreviews] = React.useState({});
  const [reviewNotes, setReviewNotes] = React.useState({});
  const [reviewDecisions, setReviewDecisions] = React.useState({});
  const [reviewConfirmations, setReviewConfirmations] = React.useState({});
  const [savedReviews, setSavedReviews] = React.useState([]);
  const [reviewSubmittingKey, setReviewSubmittingKey] = React.useState('');
  const [correctionError, setCorrectionError] = React.useState('');
  const [correctionLoadingKey, setCorrectionLoadingKey] = React.useState('');

  const loadRules = React.useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch(API + '/material-packaging-rules');
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.detail || 'Не удалось загрузить правила упаковок');
      setRules(Array.isArray(data) ? data : []);
    } catch (requestError) {
      setError(requestError?.message || 'Не удалось загрузить правила упаковок');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadSavedReviews = React.useCallback(async () => {
    if (!canPreviewHistoricalCorrection) return;
    try {
      const response = await fetch(API + '/material-packaging-reviews?limit=100');
      const data = await response.json().catch(() => ([]));
      if (!response.ok) throw new Error(data?.detail || 'Не удалось загрузить реестр сверок');
      setSavedReviews(Array.isArray(data) ? data : []);
    } catch (requestError) {
      setError(requestError?.message || 'Не удалось загрузить реестр сверок');
    }
  }, [canPreviewHistoricalCorrection]);

  React.useEffect(() => {
    if (isOpen) {
      loadRules();
      loadSavedReviews();
    }
  }, [isOpen, loadRules, loadSavedReviews]);

  const saveRule = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    setError('');
    try {
      const response = await fetch(API + '/material-packaging-rules', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          materialName:form.materialName,
          supplierId:form.supplierId || null,
          documentUnit:form.documentUnit,
          contentQuantity:form.contentQuantity,
          baseUnit:form.baseUnit,
          note:form.note,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.detail || 'Не удалось сохранить правило упаковки');
      setForm({ materialName:'', supplierId:'', documentUnit:'уп', contentQuantity:'', baseUnit:'м', note:'' });
      await loadRules();
    } catch (requestError) {
      setError(requestError?.message || 'Не удалось сохранить правило упаковки');
    } finally {
      setIsSaving(false);
    }
  };

  const supplierName = (supplierId) => (suppliers || []).find(item => String(item.id) === String(supplierId))?.name || '';
  const startRuleForReview = (row) => {
    setIsOpen(true);
    setForm({
      materialName:row.item?.name || '',
      supplierId:row.invoice?.supplierId ? String(row.invoice.supplierId) : '',
      documentUnit:row.item?.documentUnit || row.item?.unit || 'уп',
      contentQuantity:'',
      baseUnit:'',
      note:'Правило создано по накладной № ' + (row.invoice?.number || row.invoice?.id || ''),
    });
  };
  const previewHistoricalCorrection = async (row) => {
    setCorrectionError('');
    setCorrectionLoadingKey(row.key);
    try {
      const response = await fetch(API + '/material-packaging-corrections/preview', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({warehouseInvoiceId:row.invoice?.id, itemIndex:row.itemIndex}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.detail || 'Не удалось рассчитать корректировку');
      setCorrectionPreviews(current => ({...current, [row.key]:data}));
    } catch (requestError) {
      setCorrectionError(requestError?.message || 'Не удалось рассчитать корректировку');
    } finally {
      setCorrectionLoadingKey('');
    }
  };
  const confirmHistoricalReview = async (row) => {
    setCorrectionError('');
    setReviewSubmittingKey(row.key);
    try {
      const response = await fetch(API + '/material-packaging-corrections/reviews', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({warehouseInvoiceId:row.invoice?.id, itemIndex:row.itemIndex, reviewNote:reviewNotes[row.key] || '', reviewDecision:reviewDecisions[row.key] || ''}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.detail || 'Не удалось зафиксировать сверку');
      setReviewConfirmations(current => ({...current, [row.key]:data}));
      await loadSavedReviews();
    } catch (requestError) {
      setCorrectionError(requestError?.message || 'Не удалось зафиксировать сверку');
    } finally {
      setReviewSubmittingKey('');
    }
  };
  const latestReviewByItem = React.useMemo(() => {
    const result = new Map();
    for (const review of savedReviews) {
      const key = String(review.warehouseInvoiceId || '') + ':' + String(review.itemIndex ?? '');
      if (!result.has(key)) result.set(key, review);
    }
    return result;
  }, [savedReviews]);
  const decisionLabel = (decision) => ({
    confirmed:'подтверждено',
    discrepancy:'найдено расхождение',
    document_required:'нужен первичный документ',
    legacy_unclassified:'старое решение без классификации',
  }[decision] || decision || 'не классифицировано');
  const actionReviews = React.useMemo(
    () => Array.from(latestReviewByItem.values())
      .filter(review => ['discrepancy', 'document_required'].includes(review.decision)),
    [latestReviewByItem],
  );

  return (
    <section style={{...card,padding:isMobile?'12px':'14px',marginBottom:'12px'}}>
      <div style={{display:'flex',gap:'10px',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
        <div>
          <b style={{color:C.text,fontSize:'13px'}}>Упаковки и единицы учёта</b>
          <p style={{margin:'3px 0 0',color:C.textSec,fontSize:'11px',lineHeight:1.4}}>
            Подтверждённое правило переводит упаковку в базовую единицу только при новых приходах.
          </p>
        </div>
        <button type="button" onClick={() => setIsOpen(value => !value)} style={btnB}>
          <PackagePlus size={14}/>{isOpen ? 'Скрыть' : 'Настроить'}
        </button>
      </div>
      {unidentifiedReviewCount > 0 && <p role="status" style={{color:C.warning,fontSize:'12px'}}>
        Строк упаковок без однозначного индекса: {unidentifiedReviewCount}. Сверка по ним недоступна; обновите данные или проверьте исходную накладную.
      </p>}
      {reviewItems.length > 0 && (
        <div style={{marginTop:'12px',padding:'10px',border:'1.5px solid '+C.warningBorder,borderRadius:'10px',backgroundColor:C.warningLight}}>
          <div style={{display:'flex',gap:'8px',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap'}}>
            <b style={{color:C.warning,fontSize:'12px'}}>Очередь проверки упаковок: {reviewItems.length}</b>
            <span style={{color:C.textSec,fontSize:'11px'}}>История не меняется автоматически</span>
          </div>
          <div style={{display:'grid',gap:'6px',marginTop:'8px'}}>
            {reviewItems.slice(0, 10).map(row => (
              <div key={row.key} style={{padding:'8px',backgroundColor:C.bgWhite,border:'1px solid '+C.warningBorder,borderRadius:'8px'}}>
                {(() => {
                  const latestReview = latestReviewByItem.get(String(row.invoice?.id || '') + ':' + String(row.itemIndex));
                  return <>
                <div style={{display:'flex',gap:'8px',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap'}}>
                <div style={{minWidth:0}}>
                  <b style={{display:'block',color:C.text,fontSize:'12px',overflowWrap:'anywhere'}}>{row.item?.name || 'Материал'}</b>
                  <span style={{color:C.textSec,fontSize:'11px'}}>Накладная № {row.invoice?.number || row.invoice?.id} · {row.item?.documentQuantity ?? row.item?.quantity} {row.item?.documentUnit || row.item?.unit || ''}{row.invoice?.supplierName ? ' · ' + row.invoice.supplierName : ''}</span>
                  {latestReview && <span style={{display:'block',color:C.success,fontSize:'11px',marginTop:'3px'}}>Последняя сверка: {decisionLabel(latestReview.decision)} · {latestReview.reviewedBy || 'автор не указан'}</span>}
                </div>
                <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
                  {canManage && <button type="button" onClick={() => startRuleForReview(row)} style={{...btnB,fontSize:'11px',padding:'5px 8px'}}><PackagePlus size={12}/>Создать правило</button>}
                  {canPreviewHistoricalCorrection && <button type="button" onClick={() => previewHistoricalCorrection(row)} disabled={correctionLoadingKey === row.key} style={{...btnB,fontSize:'11px',padding:'5px 8px',opacity:correctionLoadingKey === row.key ? 0.65 : 1}}>{correctionLoadingKey === row.key ? 'Считаю…' : latestReview ? 'Повторная сверка' : 'Предпросмотр'}</button>}
                </div>
                </div>
                {correctionPreviews[row.key]?.preview && (
                  <p style={{color:C.info,fontSize:'11px',margin:'7px 0 0',lineHeight:1.4}}>
                    Было на складе: {correctionPreviews[row.key].preview.stored.quantity} {correctionPreviews[row.key].preview.stored.unit} → по правилу: {correctionPreviews[row.key].preview.proposed.quantity} {correctionPreviews[row.key].preview.proposed.unit}. {correctionPreviews[row.key].preview.reason}
                  </p>
                )}
                {correctionPreviews[row.key]?.dependencyCheck && (
                  <p style={{color:correctionPreviews[row.key].dependencyCheck.possibleDependencyCount ? C.warning : C.textSec,fontSize:'11px',margin:'5px 0 0',lineHeight:1.4}}>
                    {correctionPreviews[row.key].dependencyCheck.reason} Текущий остаток в исходной единице: {correctionPreviews[row.key].dependencyCheck.currentBalance.quantity} {correctionPreviews[row.key].dependencyCheck.currentBalance.unit}.
                  </p>
                )}
                {correctionPreviews[row.key]?.traceabilityStatus && (
                  <p style={{color:C.warning,fontSize:'11px',margin:'5px 0 0',lineHeight:1.4,fontWeight:'700'}}>
                    Прослеживаемость: {correctionPreviews[row.key].traceabilityStatus.reason}
                  </p>
                )}
                {correctionPreviews[row.key]?.preview && !reviewConfirmations[row.key] && (
                  <div style={{display:'flex',gap:'6px',marginTop:'7px',alignItems:'center',flexWrap:'wrap'}}>
                    <select value={reviewDecisions[row.key] || ''} onChange={event => setReviewDecisions(current => ({...current,[row.key]:event.target.value}))} style={{...inp,flex:'0 1 210px',fontSize:'11px',padding:'6px 8px'}}>
                      <option value="">Результат сверки</option>
                      <option value="confirmed">Подтверждено по документу</option>
                      <option value="discrepancy">Найдено расхождение</option>
                      <option value="document_required">Нужен первичный документ</option>
                    </select>
                    <input value={reviewNotes[row.key] || ''} onChange={event => setReviewNotes(current => ({...current,[row.key]:event.target.value}))} placeholder="Итог ручной сверки" style={{...inp,flex:'1 1 220px',fontSize:'11px',padding:'6px 8px'}}/>
                    <button type="button" onClick={() => confirmHistoricalReview(row)} disabled={reviewSubmittingKey === row.key || !reviewDecisions[row.key]} style={{...btnB,fontSize:'11px',padding:'5px 8px',opacity:reviewSubmittingKey === row.key || !reviewDecisions[row.key] ? 0.65 : 1}}>{reviewSubmittingKey === row.key ? 'Фиксирую…' : 'Зафиксировать сверку'}</button>
                  </div>
                )}
                {reviewConfirmations[row.key] && <p style={{color:C.success,fontSize:'11px',margin:'6px 0 0'}}>Сверка сохранена. Остатки и накладная не изменены.</p>}
                  </>;
                })()}
              </div>
            ))}
          </div>
          {correctionError && <p style={{color:C.danger,fontSize:'11px',margin:'8px 0 0'}}>{correctionError}</p>}
          {reviewItems.length > 10 && <p style={{color:C.textSec,fontSize:'11px',margin:'8px 0 0'}}>Показаны первые 10 строк из текущего списка накладных.</p>}
        </div>
      )}
      {isOpen && (
        <div style={{marginTop:'12px',borderTop:'1px solid '+C.border,paddingTop:'12px'}}>
          {canManage ? (
            <form onSubmit={saveRule} style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'minmax(200px,2fr) minmax(130px,1fr) 90px 90px 90px auto',gap:'8px',alignItems:'end'}}>
              <label style={{fontSize:'11px',color:C.textSec}}>Материал
                <input required value={form.materialName} onChange={event => setForm({...form,materialName:event.target.value})} placeholder="Кабель ВВГнг-LS 3х2.5" style={{...inp,margin:'4px 0 0',width:'100%',boxSizing:'border-box'}}/>
              </label>
              <label style={{fontSize:'11px',color:C.textSec}}>Поставщик
                <select value={form.supplierId} onChange={event => setForm({...form,supplierId:event.target.value})} style={{...inp,margin:'4px 0 0',width:'100%',boxSizing:'border-box'}}>
                  <option value="">Любой</option>
                  {(suppliers || []).map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                </select>
              </label>
              <label style={{fontSize:'11px',color:C.textSec}}>В документе
                <input required value={form.documentUnit} onChange={event => setForm({...form,documentUnit:event.target.value})} placeholder="уп" style={{...inp,margin:'4px 0 0',width:'100%',boxSizing:'border-box'}}/>
              </label>
              <label style={{fontSize:'11px',color:C.textSec}}>Содержит
                <input required type="number" min="0.0001" step="any" inputMode="decimal" value={form.contentQuantity} onChange={event => setForm({...form,contentQuantity:event.target.value})} placeholder="100" style={{...inp,margin:'4px 0 0',width:'100%',boxSizing:'border-box'}}/>
              </label>
              <label style={{fontSize:'11px',color:C.textSec}}>В учёте
                <input required list="packaging-base-units" value={form.baseUnit} onChange={event => setForm({...form,baseUnit:event.target.value})} placeholder="м" style={{...inp,margin:'4px 0 0',width:'100%',boxSizing:'border-box'}}/>
              </label>
              <button type="submit" disabled={isSaving} style={{...btnG,justifyContent:'center',opacity:isSaving?0.65:1}}>{isSaving ? 'Сохраняю…' : 'Сохранить'}</button>
              <label style={{gridColumn:isMobile?undefined:'span 6',fontSize:'11px',color:C.textSec}}>Примечание
                <input value={form.note} onChange={event => setForm({...form,note:event.target.value})} placeholder="Например: бухта 100 м по прайсу поставщика" style={{...inp,margin:'4px 0 0',width:'100%',boxSizing:'border-box'}}/>
              </label>
            </form>
          ) : (
            <p style={{margin:'0 0 10px',fontSize:'12px',color:C.textSec}}>Создавать правила могут директор, заместитель, кладовщик или снабженец.</p>
          )}
          <datalist id="packaging-base-units">
            <option value="м"/><option value="кг"/><option value="т"/><option value="м2"/><option value="м3"/><option value="л"/><option value="шт"/><option value="компл"/>
          </datalist>
          {error && <p style={{color:C.danger,fontSize:'12px',margin:'10px 0 0'}}>{error}</p>}
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',marginTop:'12px'}}>
            <b style={{color:C.text,fontSize:'12px'}}>Подтверждённые правила: {rules.length}</b>
            <button type="button" onClick={loadRules} disabled={isLoading} style={{...btnB,fontSize:'11px',padding:'5px 8px'}}><RefreshCw size={12}/>{isLoading ? 'Загрузка…' : 'Обновить'}</button>
          </div>
          {rules.length > 0 && (
            <div style={{display:'grid',gap:'6px',marginTop:'8px'}}>
              {rules.map(rule => (
                <div key={rule.id} style={{display:'flex',gap:'8px',justifyContent:'space-between',alignItems:'center',padding:'8px',backgroundColor:C.bg,border:'1px solid '+C.border,borderRadius:'8px',flexWrap:'wrap'}}>
                  <span style={{color:C.text,fontSize:'12px',fontWeight:'700'}}>{rule.materialName}</span>
                  <span style={{color:C.success,fontSize:'12px',fontWeight:'800'}}>{rule.documentUnit} × {rule.contentQuantity} = {rule.baseUnit} · {rule.baseUnitKind}</span>
                  <span style={{color:C.textMuted,fontSize:'11px'}}>{rule.supplierId ? supplierName(rule.supplierId) || 'Поставщик #' + rule.supplierId : 'Все поставщики'}</span>
                </div>
              ))}
            </div>
          )}
          {canPreviewHistoricalCorrection && (
            <div style={{marginTop:'14px',paddingTop:'12px',borderTop:'1px solid '+C.border}}>
              <b style={{color:C.text,fontSize:'12px'}}>Ручные сверки без изменения остатков: {savedReviews.length}</b>
              {actionReviews.length > 0 && (
                <div style={{marginTop:'7px',padding:'8px',border:'1px solid '+C.warningBorder,borderRadius:'8px',backgroundColor:C.warningLight}}>
                  <b style={{display:'block',color:C.warning,fontSize:'11px'}}>Требуют действия: {actionReviews.length}</b>
                  <span style={{display:'block',color:C.textSec,fontSize:'11px',marginTop:'3px'}}>
                    {actionReviews.slice(0, 3).map(review => `${review.materialName || 'Материал'}: ${decisionLabel(review.decision)}`).join(' · ')}{actionReviews.length > 3 ? ' …' : ''}
                  </span>
                </div>
              )}
              {savedReviews.length === 0 ? (
                <p style={{color:C.textSec,fontSize:'11px',margin:'6px 0 0'}}>Зафиксированных сверок пока нет.</p>
              ) : (
                <div style={{display:'grid',gap:'6px',marginTop:'8px'}}>
                  {savedReviews.map(review => (
                    <div key={review.id} style={{padding:'8px',backgroundColor:C.bg,border:'1px solid '+C.border,borderRadius:'8px'}}>
                      <b style={{display:'block',color:C.text,fontSize:'12px',overflowWrap:'anywhere'}}>{review.materialName || 'Материал'} · накладная № {review.invoiceNumber || review.warehouseInvoiceId}</b>
                      <span style={{display:'block',color:C.textSec,fontSize:'11px',marginTop:'3px'}}>Проверил: {review.reviewedBy || 'не указан'} · {review.reviewedAt ? new Date(review.reviewedAt).toLocaleString('ru-RU') : 'дата не указана'}</span>
                      <span style={{display:'block',color:C.warning,fontSize:'11px',marginTop:'3px'}}>Решение: {{confirmed:'подтверждено',discrepancy:'найдено расхождение',document_required:'нужен первичный документ',legacy_unclassified:'старое решение без классификации'}[review.decision] || review.decision}. Остатки не изменены.</span>
                      <span style={{display:'block',color:C.textSec,fontSize:'11px',marginTop:'3px'}}>Статус цепочки: {review.traceabilityState}.</span>
                      <span style={{display:'block',color:C.textSec,fontSize:'11px',marginTop:'3px',overflowWrap:'anywhere'}}>{review.reviewNote}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function WarehouseInvoicesPanel({
  companyContext,
  refreshData,
  user,
  showForm,
  setShowForm,
  newInvoice,
  setNewInvoice,
  suppliers,
  counterparties = [],
  projects,
  estimatesList,
  getProjectWorkPackageOptions,
  getProjectEstimateWorkOptions,
  invoices,
  saveInvoiceNew,
  uploadPhoto,
  fileSrc,
  setShowPhotoModal,
  setSverkaModal,
  warehouseInvoiceItems,
  isSupplyDeliveryInvoice,
  warehouseInvoiceEstimateControl,
  renderInvoiceControlActions,
  showPreview,
  buildInvoiceContent,
  setShowQRModal,
  materials = [],
  materialControlSummaryForProject,
  setWarehouseTab,
  setSelectedWarehouseProject,
  setNewTransfer,
  setShowTransferForm,
  materialTransfers = [],
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnR,
  tbl,
  tblH,
  tblC,
  VAT_OPTIONS,
  UNITS,
  MATERIAL_CATEGORIES,
  isMobile = false,
  openReceiveInvoice,
}) {
  const [invoiceSearch, setInvoiceSearch] = React.useState('');
  const [panelError, setPanelError] = React.useState('');
  const [visibleInvoices, setVisibleInvoices] = React.useState(isMobile ? INVOICE_VISIBLE_MOBILE : INVOICE_VISIBLE_DESKTOP);
  const invoiceStep = isMobile ? INVOICE_VISIBLE_MOBILE : INVOICE_VISIBLE_DESKTOP;
  const deferredInvoiceSearch = React.useDeferredValue(invoiceSearch);
  const invoiceItems = newInvoice.items || [];
  const invoiceTotal = invoiceItems.reduce((sum, item) => sum + (Number(item.lineTotal || 0) || Number(item.quantity || 0) * Number(item.price || 0)), 0);
  const materialEstimates = (estimatesList || []).filter(est => est.projectName === newInvoice.location && est.smetaType === 'Материалы');
  const draftEstimateControl = warehouseInvoiceEstimateControl ? warehouseInvoiceEstimateControl(newInvoice) : [];
  const draftControlIssues = draftEstimateControl.filter(row => ['danger', 'warning'].includes(row.severity));
  const canPrepareTransfer = typeof setNewTransfer === 'function' && typeof setShowTransferForm === 'function';

  const toNum = value => {
    const parsed = Number(String(value ?? '').replace(',', '.').replace(/\s+/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const normalizeText = React.useCallback(value => String(value || '')
    .toLowerCase()
    .replace(/[.,;:()«»"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim(), []);

  const invoiceProjectName = (inv = {}) => invoiceProcurementProject(inv);

  const packageOf = (row = {}) => String(row.workPackage || row.work_package || row.packageName || '').trim();
  const invoiceLineKeyFor = ({ materialName = '', workPackage = '', unit = '' } = {}) => [
    normalizeText(materialName),
    normalizeText(workPackage),
    normalizeText(unit),
  ].join('|');

  const stockForInvoiceItem = (projectName, item = {}, ctrl = {}) => {
    if (!projectName) return null;
    const itemPackage = packageOf(ctrl) || packageOf(item);
    const names = [item.name, ctrl.canonicalName, ctrl.name].map(normalizeText).filter(Boolean);
    const projectMaterials = (materials || []).filter(material => material.project === projectName);
    const packageMatches = material => !itemPackage || packageOf(material) === itemPackage;
    const nameMatches = material => {
      const materialName = normalizeText(material.name);
      return names.some(name => materialName === name || (name && (materialName.includes(name) || name.includes(materialName))));
    };
    return projectMaterials.find(material => packageMatches(material) && nameMatches(material)) ||
      projectMaterials.find(nameMatches) ||
      null;
  };

  const transferQuantity = (invoiceQty, stockQty) => {
    const qty = stockQty > 0 ? Math.min(invoiceQty || stockQty, stockQty) : 0;
    if (qty <= 0) return '';
    return String(Math.round(qty * 1000) / 1000);
  };

  const prepareTransferFromInvoice = (inv, invoiceRows, estimateControl) => {
    const projectName = invoiceProjectName(inv);
    if (!projectName || invoicePhysicalLocation(inv) === 'Основной склад') {
      setPanelError('Эта накладная заведена на основной склад. Для передачи выберите объектную накладную или сделайте перемещение на объект.');
      return;
    }
    const transferItems = [];
    const remainingStock = new Map();
    const identified = new Set(identifiedInvoiceLines(invoiceRows.items));
    (invoiceRows.items || []).forEach((item, index) => {
      if (!item?.name || !identified.has(item)) return;
      const ctrl = estimateControl[index] || {};
      const stock = stockForInvoiceItem(projectName, item, ctrl);
      const materialName = stock?.name || item.name;
      const unit = stock?.unit || ctrl.rowUnit || item.unit || 'шт';
      const workPackage = packageOf(stock || {}) || packageOf(ctrl) || packageOf(item);
      const stockQty = remainingStock.has(stock) ? remainingStock.get(stock) : toNum(stock?.quantity);
      const proposedQty = transferQuantity(toNum(item.quantity), stockQty);
      const suggestedQty = proposedQty ? String(Math.min(toNum(proposedQty), stockQty)) : '';
      remainingStock.set(stock, Math.max(0, stockQty - toNum(suggestedQty)));
      const invoiceLineKey = invoiceLineKeyFor({ materialName: item.name, workPackage, unit });
      transferItems.push({
        materialName,
        quantity: suggestedQty,
        unit,
        workPackage,
        invoiceId: inv.id || null,
        invoiceLineKey,
        invoiceLineIndex: item.invoiceLineIndex,
        invoiceNumber: inv.number || '',
      });
    });

    if (!transferItems.length) {
      setPanelError('Нет строк с однозначным индексом исходной накладной. Обновите данные или проверьте источник поступления.');
      return;
    }
    const first = transferItems[0];
    const invoiceLabel = ['накладной №' + (inv.number || inv.id || ''), inv.date ? 'от ' + inv.date : ''].filter(Boolean).join(' ');
    setSelectedWarehouseProject?.(projectName);
    setNewTransfer(createMaterialTransferForm({
      materialName: first.materialName,
      quantity: first.quantity,
      unit: first.unit || 'шт',
      workPackage: transferItems.length === 1 ? (first.workPackage || '') : '',
      items: transferItems,
      toPerson: '',
      toPersonRole: '',
      toUserId: '',
      fromLocation: projectName,
      invoiceId: inv.id || null,
      invoiceLineKey: first.invoiceLineKey || '',
      invoiceLineIndex: first.invoiceLineIndex ?? null,
      invoiceNumber: inv.number || '',
      notes: 'Подготовлено из ' + invoiceLabel + '. Проверьте количество перед передачей.',
    }));
    setWarehouseTab?.('objects');
    setShowTransferForm(true);
  };

  const controlTone = (row = {}) => {
    if (row.severity === 'danger') return {color:C.danger, bg:C.dangerLight, border:C.dangerBorder};
    if (row.severity === 'warning') return {color:C.warning, bg:C.warningLight, border:C.warningBorder};
    if (row.severity === 'info') return {color:C.info, bg:C.infoLight, border:C.infoBorder};
    if (row.severity === 'success') return {color:C.success, bg:C.successLight, border:C.successBorder};
    return {color:C.textSec, bg:C.bg, border:C.border};
  };

  const invoiceControlSummary = (rows = []) => {
    const filled = rows.filter(row => row.name);
    return {
      ok: filled.filter(row => row.severity === 'success').length,
      outside: filled.filter(row => row.status === 'Вне сметы').length,
      composite: filled.filter(row => row.isCompositeWorkMaterial || row.status === 'Комплектация работы').length,
      over: filled.filter(row => row.overText && row.overText !== '—').length,
      price: filled.filter(row => row.priceOverText && row.priceOverText !== '—').length,
    };
  };

  const renderControlBadge = (row) => {
    const tone = controlTone(row);
    return (
      <span style={{
        display:'inline-flex',
        alignItems:'center',
        gap:'4px',
        padding:'3px 8px',
        borderRadius:'999px',
        backgroundColor:tone.bg,
        border:'1px solid '+tone.border,
        color:tone.color,
        fontSize:'10px',
        fontWeight:'800',
        whiteSpace:'nowrap',
      }}>
        {row?.status || '—'}
      </span>
    );
  };

  const invoiceQuickItems = React.useCallback((inv = {}) => (
    Array.isArray(inv.items) ? inv.items.filter(item => (item?.name || '').trim()) : []
  ), []);

  const invoiceQuickSearchText = React.useCallback((inv = {}) => {
    const directItems = invoiceQuickItems(inv);
    return [
      inv.number,
      inv.date,
      formatRuDate(inv.date),
      inv.supplierName,
      inv.acceptedBy,
      inv.location,
      inv.project,
      inv.status,
      directItems.map(item => item.name).join(' '),
    ].join(' ');
  }, [invoiceQuickItems]);

  const invoiceSearchMatches = React.useCallback((inv, normalizedSearch) => {
    if (!normalizedSearch) return true;
    if (normalizeText(invoiceQuickSearchText(inv)).includes(normalizedSearch)) return true;
    if (invoiceQuickItems(inv).length) return false;
    const reconstructedText = (warehouseInvoiceItems(inv).items || []).map(item => item.name).join(' ');
    return normalizeText(reconstructedText).includes(normalizedSearch);
  }, [invoiceQuickItems, invoiceQuickSearchText, normalizeText, warehouseInvoiceItems]);

  const normalizedInvoiceSearch = normalizeText(deferredInvoiceSearch);
  const filteredInvoiceRows = React.useMemo(() => (
    (invoices || [])
      .filter(inv => invoiceSearchMatches(inv, normalizedInvoiceSearch))
      .map(inv => ({ inv, quickPositionCount: invoiceQuickItems(inv).length }))
  ), [invoices, normalizedInvoiceSearch, invoiceSearchMatches, invoiceQuickItems]);
  const displayedInvoiceRows = React.useMemo(
    () => filteredInvoiceRows.slice(0, visibleInvoices),
    [filteredInvoiceRows, visibleInvoices],
  );
  const hiddenInvoices = Math.max(0, filteredInvoiceRows.length - displayedInvoiceRows.length);
  const preparedInvoices = React.useMemo(() => (
    displayedInvoiceRows.map(({ inv }) => {
      const invoiceRows = warehouseInvoiceItems(inv);
      const estimateControl = warehouseInvoiceEstimateControl ? warehouseInvoiceEstimateControl(inv) : [];
      const estimateIssues = estimateControl.filter(row => ['danger', 'warning'].includes(row.severity));
      const projectName = invoiceProjectName(inv);
      const project = uniqueStoredProjectForName(projects, projectName);
      const materialSummary = project && typeof materialControlSummaryForProject === 'function'
        ? materialControlSummaryForProject(project)
        : null;
      return { inv, invoiceRows, estimateControl, estimateIssues, projectName, materialSummary };
    })
  ), [displayedInvoiceRows, warehouseInvoiceItems, warehouseInvoiceEstimateControl, materialControlSummaryForProject, projects]);
  const totalPositions = React.useMemo(
    () => (invoices || []).reduce((sum, inv) => sum + invoiceQuickItems(inv).length, 0),
    [invoices, invoiceQuickItems],
  );
  const packagingReviewCount = React.useMemo(
    () => (invoices || []).reduce(
      (sum, inv) => sum + invoiceQuickItems(inv).filter(item => item?.conversionStatus === 'needs_review').length,
      0,
    ),
    [invoices, invoiceQuickItems],
  );
  const packagingReviewItems = React.useMemo(
    () => (invoices || []).flatMap(inv => identifiedInvoiceLines(inv.items)
      .flatMap(item => item?.name?.trim() && item.conversionStatus === 'needs_review' ? [{
        key:String(inv.id || inv.number || 'invoice') + ':' + item.invoiceLineIndex,
        invoice:inv,
        item,
        itemIndex:item.invoiceLineIndex,
      }] : [])),
    [invoices],
  );
  const filteredPositions = filteredInvoiceRows.reduce((sum, row) => sum + row.quickPositionCount, 0);

  React.useEffect(() => {
    setVisibleInvoices(isMobile ? INVOICE_VISIBLE_MOBILE : INVOICE_VISIBLE_DESKTOP);
  }, [isMobile, invoiceSearch, invoices?.length]);

  const buildEstimateReconciliationReport = (estimate) => {
    const smetaItems = (estimate.sections || []).flatMap(section => section.items || []);
    const filledItems = invoiceItems.filter(item => item.name && item.quantity);
    let report = '📊 СВЕРКА НАКЛАДНОЙ СО СМЕТОЙ\n';
    report += 'Смета: ' + estimate.name + '\n\n';

    const norm = (value) => String(value || '').toLowerCase().replace(/[хx×]/g, 'x').replace(/[,.]/g, '.').replace(/\s+/g, ' ').trim();

    filledItems.forEach(invItem => {
      const matched = smetaItems.find(si => (
        norm(si.name).includes(norm(invItem.name)) ||
        norm(invItem.name).includes(norm(si.name)) ||
        norm(si.name).split(' ').filter(word => word.length > 3).every(word => norm(invItem.name).includes(word))
      ));
      if (matched) {
        const need = Number(matched.quantity || 0);
        const got = Number(invItem.quantity || 0);
        const diff = need - got;
        report += `✅ ${invItem.name}\n`;
        report += `   По смете: ${need} ${matched.unit}\n`;
        report += `   Получено: ${got} ${invItem.unit}\n`;
        report += diff > 0 ? `   ⚠️ Дефицит: ${diff}\n\n` : '   ✅ Достаточно\n\n';
      } else {
        report += `❓ ${invItem.name} — не найдено в смете\n\n`;
      }
    });

    return report;
  };

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px'}}>
        <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Накладные</b>
        <button onClick={() => (typeof openReceiveInvoice === 'function' ? openReceiveInvoice(newInvoice?.location || '') : setShowForm(!showForm))} style={btnO}><Plus size={14}/>Принять товар</button>
      </div>
      <FormErrorNotice message={panelError} onClose={() => setPanelError('')} />

      <div style={{display:'grid',gridTemplateColumns:isMobile?'repeat(2,minmax(0,1fr))':'repeat(5,minmax(0,1fr))',gap:'8px',marginBottom:'12px'}}>
        <div style={{padding:'10px',border:'1px solid '+C.border,borderRadius:'10px',backgroundColor:C.bg}}>
          <p style={{margin:'0 0 3px',fontSize:'10px',color:C.textSec}}>Накладных</p>
          <b style={{color:C.text,fontSize:'15px'}}>{filteredInvoiceRows.length}</b>
        </div>
        <div style={{padding:'10px',border:'1px solid '+C.border,borderRadius:'10px',backgroundColor:C.bg}}>
          <p style={{margin:'0 0 3px',fontSize:'10px',color:C.textSec}}>Сохранённых позиций</p>
          <b style={{color:C.text,fontSize:'15px'}}>{filteredPositions}</b>
        </div>
        <div style={{padding:'10px',border:'1px solid '+C.border,borderRadius:'10px',backgroundColor:C.bg}}>
          <p style={{margin:'0 0 3px',fontSize:'10px',color:C.textSec}}>Всего накладных</p>
          <b style={{color:C.text,fontSize:'15px'}}>{(invoices || []).length}</b>
        </div>
        <div style={{padding:'10px',border:'1px solid '+C.border,borderRadius:'10px',backgroundColor:C.bg}}>
          <p style={{margin:'0 0 3px',fontSize:'10px',color:C.textSec}}>Показано</p>
          <b style={{color:C.text,fontSize:'15px'}}>{preparedInvoices.length}/{filteredInvoiceRows.length}</b>
        </div>
        <div style={{padding:'10px',border:'1px solid '+(packagingReviewCount ? C.warningBorder : C.border),borderRadius:'10px',backgroundColor:packagingReviewCount ? C.warningLight : C.bg}}>
          <p style={{margin:'0 0 3px',fontSize:'10px',color:C.textSec}}>Упаковок проверить</p>
          <b style={{color:packagingReviewCount ? C.warning : C.success,fontSize:'15px'}}>{packagingReviewCount}</b>
        </div>
      </div>
      {totalPositions > 0 && (
        <div style={{margin:'-6px 0 10px'}}>
          <p style={{color:C.textMuted,fontSize:'11px',margin:0}}>
            Всего сохранённых строк по накладным: {totalPositions}. Детальная сверка считается только для показанных карточек.
          </p>
          {packagingReviewCount > 0 && (
            <p style={{color:C.warning,fontSize:'11px',margin:'4px 0 0',fontWeight:'700'}}>
              Строки с неизвестной упаковкой остаются в единице документа и не закрывают метры, килограммы или тонны по смете до подтверждения правила.
            </p>
          )}
        </div>
      )}

      <PackagingRulesPanel
        user={user}
        suppliers={suppliers}
        reviewItems={packagingReviewItems}
        unidentifiedReviewCount={packagingReviewCount - packagingReviewItems.length}
        C={C}
        card={card}
        inp={inp}
        btnB={btnB}
        btnG={btnG}
        isMobile={isMobile}
      />

      <div style={{position:'relative',marginBottom:'12px'}}>
        <Search size={14} style={{position:'absolute',left:12,top:'50%',transform:'translateY(-50%)',color:C.textMuted}} />
        <input
          value={invoiceSearch}
          onChange={event => setInvoiceSearch(event.target.value)}
          placeholder="Поиск: номер, объект, поставщик, материал"
          style={{...inp,marginBottom:0,paddingLeft:34,width:'100%',boxSizing:'border-box'}}
        />
      </div>

      {showForm && (
        <WarehouseInvoiceForm
          user={user}
          newInvoice={newInvoice}
          setNewInvoice={setNewInvoice}
          suppliers={suppliers}
          counterparties={counterparties}
          projects={projects}
          materialEstimates={materialEstimates}
          getProjectWorkPackageOptions={getProjectWorkPackageOptions}
          getProjectEstimateWorkOptions={getProjectEstimateWorkOptions}
          invoiceItems={invoiceItems}
          invoiceTotal={invoiceTotal}
          draftEstimateControl={draftEstimateControl}
          draftControlIssues={draftControlIssues}
          saveInvoiceNew={saveInvoiceNew}
          uploadPhoto={uploadPhoto}
          fileSrc={fileSrc}
          setShowForm={setShowForm}
          setShowPhotoModal={setShowPhotoModal}
          setSverkaModal={setSverkaModal}
          buildEstimateReconciliationReport={buildEstimateReconciliationReport}
          renderControlBadge={renderControlBadge}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnR={btnR}
          VAT_OPTIONS={VAT_OPTIONS}
          UNITS={UNITS}
          onOpenManualReceipt={typeof openReceiveInvoice === 'function' ? () => openReceiveInvoice(newInvoice?.location || '', { mode: 'manual', keepDraft: true }) : undefined}
          onOpenScanReceipt={typeof openReceiveInvoice === 'function' ? () => openReceiveInvoice(newInvoice?.location || '', { mode: 'scan', keepDraft: true }) : undefined}
          onOpenDeliveryReceipt={() => window.dispatchEvent(new CustomEvent('stroyka:open-pending-deliveries'))}
          MATERIAL_CATEGORIES={MATERIAL_CATEGORIES}
          isMobile={isMobile}
        />
      )}

      {preparedInvoices.map(({ inv, invoiceRows, estimateControl, estimateIssues, projectName, materialSummary }) => {
        return (
          <WarehouseInvoiceCard
            companyContext={companyContext}
            refreshData={refreshData}
            inp={inp}
            user={user}
            key={inv.id}
            inv={inv}
            invoiceRows={invoiceRows}
            estimateControl={estimateControl}
            estimateIssues={estimateIssues}
            isSupplyDeliveryInvoice={isSupplyDeliveryInvoice}
            invoiceControlSummary={invoiceControlSummary}
            renderControlBadge={renderControlBadge}
            renderInvoiceControlActions={renderInvoiceControlActions}
            showPreview={showPreview}
            buildInvoiceContent={buildInvoiceContent}
            setShowQRModal={setShowQRModal}
            fileSrc={fileSrc}
            setShowPhotoModal={setShowPhotoModal}
            projectName={projectName}
            materialSummary={materialSummary}
            materialTransfers={materialTransfers}
            onPrepareTransfer={canPrepareTransfer ? () => prepareTransferFromInvoice(inv, invoiceRows, estimateControl) : null}
            C={C}
            card={card}
            btnB={btnB}
            btnG={btnG}
            tbl={tbl}
            tblH={tblH}
            tblC={tblC}
            isMobile={isMobile}
          />
        );
      })}

      {hiddenInvoices > 0 && (
        <button
          type="button"
          onClick={() => setVisibleInvoices(limit => Math.min(filteredInvoiceRows.length, limit + invoiceStep))}
          style={{...btnG,width:'100%',justifyContent:'center',marginTop:'10px'}}
        >
          Показать ещё {Math.min(hiddenInvoices, invoiceStep)} накладных
        </button>
      )}

      {(invoices || []).length === 0 && <p style={{color:C.textMuted,textAlign:'center',padding:'30px'}}>Накладных нет</p>}
      {(invoices || []).length > 0 && filteredInvoiceRows.length === 0 && <p style={{color:C.textMuted,textAlign:'center',padding:'30px'}}>Поиск ничего не нашёл</p>}
    </div>
  );
}
