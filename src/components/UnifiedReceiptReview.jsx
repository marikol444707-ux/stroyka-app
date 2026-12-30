import React from 'react';
import { readApiJson, SERVER_REJECTED_MESSAGE } from '../api';
import SupplyFileLink from '../features/supply/SupplyFileLink';
import { normalizeUnit } from '../utils/measureUtils';
import RussianPeriodField, { isDocumentDate } from './common/RussianPeriodField';
import { formatRuDate } from '../utils/ruDate';
import SupplyDestinationField from './supply/SupplyDestinationField';
import { DESTINATION_ROLES, deliveryWarehouse } from '../utils/deliveryWarehouse';

const documentType = parsed => (parsed.documentType || parsed.document_type) === 'universal_transfer_document' ? 'upd' : (parsed.documentType || parsed.document_type || '');
export const receiptPayload = ({ parsed = {}, originalUrls = [], location = '', companyId, projectId, sourceSupplierInvoiceId, selectedBatchId, explicitSelectionConfirmed }) => {
  const type = documentType(parsed);
  return {
    document: {
      documentType: type,
      ...(type === 'payment_invoice' ? {
        invoiceNumber: parsed.invoiceNumber || parsed.invoice_number || parsed.number || '',
        invoiceDate: parsed.invoiceDate || parsed.invoice_date || parsed.date || '',
      } : {
        waybillNumber: parsed.waybillNumber || parsed.number || parsed.invoiceNumber || '',
        waybillDate: parsed.waybillDate || parsed.date || parsed.invoiceDate || '',
      }),
      supplierInn: parsed.supplierInn || parsed.supplier_inn || '',
      supplierName: parsed.supplierName || parsed.supplier_name || parsed.supplier || '',
      buyerInn: parsed.buyerInn || parsed.buyer_inn || '',
      lines: (parsed.lines || parsed.items || []).map(item => ({ materialName: item.materialName || item.name || '', unit: normalizeUnit(item.unit || '') || item.unit || '', quantity: item.quantity, price: item.price })),
    },
    originalUrls,
    ...(type === 'inventory_act' ? {inventoryOnly:true,warehouseTarget:'main'} : {}),
    ...(companyId != null ? { companyId } : {}),
    ...(projectId != null ? { projectId } : {}),
    ...(location && location !== 'Основной склад' ? { project: location } : {}),
    ...(sourceSupplierInvoiceId != null ? { sourceSupplierInvoiceId } : {}),
    ...(selectedBatchId != null ? { selectedBatchId, explicitSelectionConfirmed: explicitSelectionConfirmed === true } : {}),
  };
};
const positiveId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const accepted = line => Boolean(line.receivedAt || line.warehouseInvoiceId) || ['Принято', 'Проблема'].includes(line.status);
const qualityDocumentLabels = { certificate: 'Сертификат', quality_passport: 'Паспорт качества' };
const qualityFileTypes = 'application/pdf,image/jpeg,image/png,image/webp';

function requireReceipt(response, data, confirmed) {
  if (!response.ok || data?.ok !== true || data.detail || data.error || !confirmed) {
    const message = data?.detail || data?.error;
    throw new Error(typeof message === 'string' && message ? message : 'Сервер не подтвердил приёмку. Проверьте поставку перед повтором.');
  }
}

export default function UnifiedReceiptReview({ API, scan, requiredDelivery, onNewDocument, onConfirmed, onOpenReceipt, onCancel, onDifferentDocument, onWaybillRequired, onOptionalScan, role }) {
  const initialPayload = React.useMemo(() => receiptPayload(scan), [scan]);
  const [payload, setPayload] = React.useState(initialPayload);
  const [documentDraft, setDocumentDraft] = React.useState(initialPayload.document);
  const [dateInputValid, setDateInputValid] = React.useState(true);
  const [dateRevision, setDateRevision] = React.useState(0);
  React.useEffect(() => {
    setPayload(initialPayload); setDocumentDraft(initialPayload.document);
    setDateInputValid(true); setDateRevision(value => value + 1);
  }, [initialPayload]);
  const [result, setResult] = React.useState(null);
  const [error, setError] = React.useState('');
  const [actual, setActual] = React.useState({});
  const [confirmed, setConfirmed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [uploadingQuality, setUploadingQuality] = React.useState(false);
  const qualityUpload = React.useRef(null);
  const [complete, setComplete] = React.useState(false);
  const [selectedCandidate, setSelectedCandidate] = React.useState('');
  const [selectionConfirmed, setSelectionConfirmed] = React.useState(false);
  const onDateValidityChange = React.useCallback(valid => {
    setDateInputValid(valid);
    if (!valid) { setConfirmed(false); setSelectionConfirmed(false); }
  }, []);
  const submitting = React.useRef(false);
  const choosing = React.useRef(false);
  const generation = React.useRef(0);
  const delivery = scan.delivery && positiveId(scan.delivery.id) ? scan.delivery : null;
  const shippedQty = delivery?.shippedQuantity ?? delivery?.plannedQuantity;
  const deliveryProject = String(delivery?.project || delivery?.projectName || scan.location || '').trim();
  const projectReceipt = Boolean(deliveryProject && deliveryProject !== 'Основной склад');
  const actorRole = role || scan.role || '';
  const [destinationChoice, setDestinationChoice] = React.useState(delivery?.deliveryWarehouseTarget || null);
  React.useEffect(() => {
    setDestinationChoice(delivery?.deliveryWarehouseTarget || null);
  }, [delivery?.id, delivery?.deliveryWarehouseTarget]);
  const savedDestination = deliveryWarehouse(deliveryProject, delivery?.deliveryWarehouseTarget).target;
  const destinationChanged = Boolean(destinationChoice && savedDestination && destinationChoice !== savedDestination);
  const destinationPayload = destinationChanged ? { deliveryWarehouseTarget: destinationChoice } : {};
  const directDestination = deliveryWarehouse(deliveryProject, destinationChoice || delivery?.deliveryWarehouseTarget);
  const draftKey = scan.companyId && scan.receiverId && delivery
    ? JSON.stringify(['receipt-qty', scan.companyId, scan.receiverId, delivery.id, shippedQty]) : null;
  const [acceptedQty, setAcceptedQty] = React.useState('');
  const [qualityStatus, setQualityStatus] = React.useState('Принято');
  const [taskId, setTaskId] = React.useState(null);
  React.useEffect(() => {
    let draft = null;
    try { if (draftKey) draft = sessionStorage.getItem(draftKey); } catch { /* private mode */ }
    setAcceptedQty(draft ?? String(shippedQty ?? ''));
    setQualityStatus(draft != null ? 'Недостача' : 'Принято');
    setTaskId(null);
  }, [draftKey, shippedQty, delivery?.id]);
  const shortage = acceptedQty !== '' && Number(acceptedQty) >= 0
    ? Number((Number(shippedQty) - Number(acceptedQty)).toFixed(4)) : 0;
  const changeQuantity = value => {
    setAcceptedQty(value);
    setError('');
    try {
      if (!draftKey) return;
      if (value !== '' && Number(value) >= 0 && Number(value) < Number(shippedQty)) sessionStorage.setItem(draftKey, value);
      else sessionStorage.removeItem(draftKey);
    } catch { /* keep in memory */ }
  };
  const sendShortage = async () => {
    if (submitting.current || taskId || !delivery || !projectReceipt || !(shortage > 0)) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/supply-deliveries/' + delivery.id + '/shortage-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Company-Id': String(scan.companyId), 'X-Company-Mode': 'company' },
        body: JSON.stringify({ receivedQuantity: acceptedQty }),
      });
      const data = await readApiJson(response);
      if (!response.ok || !positiveId(data.taskId)) throw new Error(typeof data.detail === 'string' ? data.detail : 'Поручение не подтверждено. Проверьте список поручений.');
      setTaskId(data.taskId);
    } catch (err) { setError(err.message || SERVER_REJECTED_MESSAGE); }
    finally { submitting.current = false; setBusy(false); }
  };
  React.useEffect(() => {
    const token = generation;
    const current = ++token.current;
    setResult(null); setError(''); setActual({}); setConfirmed(false); setComplete(false); setBusy(false);
    qualityUpload.current?.abort(); qualityUpload.current = null; setUploadingQuality(false);
    setSelectedCandidate(''); setSelectionConfirmed(false); choosing.current = false;
    if (!payload.originalUrls.length) {
      if (scan.manualEntry) {
        setResult({ status: 'no_match', postingAllowed: false, reasons: ['manual_entry'] });
        return;
      }
      if (!delivery) setError('Оригинал документа не загружен. Приёмка заблокирована.');
      return;
    }
    fetch(API + '/warehouse-receipts/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(async response => { const data = await readApiJson(response); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Не удалось сверить документ'); return data; })
      .then(data => { if (current === generation.current) setResult(data); })
      .catch(err => { if (current === generation.current) setError(err.message || SERVER_REJECTED_MESSAGE); });
    return () => { token.current++; qualityUpload.current?.abort(); };
  }, [API, payload, delivery, scan.manualEntry]);
  const paymentDocument = initialPayload.document.documentType === 'payment_invoice' || documentDraft.documentType === 'payment_invoice';
  const documentChanged = documentDraft !== payload.document;
  const dateKey = documentDraft.documentType === 'payment_invoice' ? 'invoiceDate' : 'waybillDate';
  const documentDateValid = dateInputValid && isDocumentDate(documentDraft[dateKey]);
  const initialDateKey = initialPayload.document.documentType === 'payment_invoice' ? 'invoiceDate' : 'waybillDate';
  const missingScanDate = initialPayload.originalUrls.length > 0 && !isDocumentDate(initialPayload.document[initialDateKey]);
  const candidates = (result?.candidateBatches || []).filter(candidate => positiveId(candidate.id)
    && (payload.companyId == null || candidate.companyId == null || String(candidate.companyId) === String(payload.companyId))
    && (payload.sourceSupplierInvoiceId == null || String(candidate.sourceSupplierInvoiceId) === String(payload.sourceSupplierInvoiceId)));
  const chosenCandidate = candidates.find(candidate => String(candidate.id) === selectedCandidate);
  const sourceChoice = result?.status === 'source_selection';
  const canChoose = Boolean(chosenCandidate && selectionConfirmed && documentDateValid && !documentChanged && !busy
    && (!sourceChoice || (positiveId(chosenCandidate.sourceSupplierInvoiceId) && onWaybillRequired)));
  const chooseCandidate = () => {
    if (!canChoose || choosing.current) return;
    choosing.current = true;
    const selection = { selectedBatchId: Number(chosenCandidate.id), explicitSelectionConfirmed: true,
      ...(positiveId(chosenCandidate.sourceSupplierInvoiceId) ? { sourceSupplierInvoiceId: Number(chosenCandidate.sourceSupplierInvoiceId) } : {}) };
    generation.current++;
    setResult(null); setConfirmed(false); setActual({});
    if (sourceChoice) {
      onWaybillRequired({ ...selection, sourceInvoiceOriginalUrls: payload.originalUrls, sourceInvoiceDocument: payload.document });
    } else {
      setPayload({ ...payload, ...selection });
    }
  };
  const lines = result?.matchedBatch?.lines || [];
  const remaining = lines.filter(line => !accepted(line));
  const matchedLocation = result?.matchedBatch?.project || payload.project || 'Основной склад';
  const matchedDestination = deliveryWarehouse(matchedLocation, destinationChoice || result?.matchedBatch?.deliveryWarehouseTarget);
  const destinationMismatch = Boolean(payload.project && result?.matchedBatch?.project && payload.project !== result.matchedBatch.project);
  const canEditDestination = Boolean(delivery) && DESTINATION_ROLES.includes(actorRole) && deliveryProject && deliveryProject !== 'Основной склад' && !complete;
  const wrongDelivery = requiredDelivery && !lines.some(line => String(line.id) === String(requiredDelivery.id));
  const valid = !wrongDelivery && remaining.length > 0 && remaining.every(line => {
    const value = actual[line.id]?.receivedQuantity;
    return value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= Number(line.shippedQuantity);
  });
  const change = (id, key, value) => setActual(prev => ({ ...prev, [id]: { ...prev[id], [key]: value } }));
  const qualityCompanyId = result?.matchedBatch?.companyId;
  const qualityProjectId = result?.matchedBatch?.projectId;
  const canUploadQuality = !destinationMismatch && !wrongDelivery && !documentChanged && positiveId(qualityCompanyId)
    && (matchedLocation === 'Основной склад' || positiveId(qualityProjectId));

  async function uploadQualityFile(event, line, kind) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || qualityUpload.current || submitting.current || !canUploadQuality) return;
    if ((actual[line.id]?.qualityDocuments || []).length >= 10) return;
    if (!qualityFileTypes.split(',').includes(file.type)) {
      setError('Выберите PDF или изображение JPEG, PNG, WebP');
      return;
    }
    const current = generation.current;
    const controller = new AbortController();
    qualityUpload.current = controller;
    setUploadingQuality(true);
    setError('');
    const form = new FormData();
    form.append('file', file);
    form.append('context', 'receipt-quality');
    if (matchedLocation !== 'Основной склад') {
      form.append('projectId', String(qualityProjectId));
      form.append('projectName', matchedLocation);
    }
    try {
      const response = await fetch(API + '/upload-photo', {
        method: 'POST', body: form, signal: controller.signal,
        headers: {'X-Company-Id': String(qualityCompanyId), 'X-Company-Mode': 'company'},
      });
      const data = await readApiJson(response);
      const url = data?.contentUrl || data?.url;
      if (!response.ok || typeof url !== 'string' || !/^\/tenant-files\/[1-9][0-9]*\/content$/.test(url)) {
        throw new Error(typeof data?.detail === 'string' ? data.detail : 'Не удалось сохранить файл качества');
      }
      if (current !== generation.current) return;
      setActual(prev => {
        const previous = prev[line.id] || {};
        const documents = previous.qualityDocuments || [];
        if (documents.some(doc => doc.url === url)) return prev;
        return { ...prev, [line.id]: { ...previous, qualityDocuments: [...documents, {kind, url, name:file.name}] } };
      });
    } catch (error) {
      if (!controller.signal.aborted && current === generation.current) setError(error.message || SERVER_REJECTED_MESSAGE);
    } finally {
      if (qualityUpload.current === controller) {
        qualityUpload.current = null;
        if (current === generation.current) setUploadingQuality(false);
      }
    }
  }

  const submit = async () => {
    if (!documentDateValid || paymentDocument || destinationMismatch || qualityUpload.current || submitting.current || complete || !confirmed || !valid || documentDraft !== payload.document || result?.status !== 'match') return;
    submitting.current = true; setBusy(true); setError('');
    const current = generation.current;
    try {
      const actualLines = remaining.map(line => {
        const row = actual[line.id];
        const documents = row.qualityDocuments || [];
        return {
          deliveryId: line.id, receivedQuantity: Number(row.receivedQuantity),
          qualityStatus: row.qualityStatus || 'Принято', qualityNotes: row.qualityNotes || '',
          claimDescription: row.claimDescription || '',
          ...(documents.length ? {qualityDocuments: documents.map(({kind, url}) => ({kind, url}))} : {}),
        };
      });
      const response = await fetch(API + '/warehouse-receipts/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, physicalReceiptConfirmed: true, actualLines,
          ...destinationPayload }),
      });
      const data = await readApiJson(response);
      const ids = data?.warehouseInvoiceIds;
      const hasGoods = remaining.some(line => Number(actual[line.id].receivedQuantity) > 0);
      requireReceipt(response, data, Array.isArray(ids) && ids.every(positiveId) && (!hasGoods || ids.length > 0));
      if (current !== generation.current) return;
      try { if (draftKey) sessionStorage.removeItem(draftKey); } catch { /* private mode */ }
      setComplete(true); onConfirmed?.(data);
    } catch (err) { if (current === generation.current) setError(err.message || SERVER_REJECTED_MESSAGE); }
    finally { submitting.current = false; if (current === generation.current) setBusy(false); }
  };
  const editDocument = (key, value) => {
    setConfirmed(false); setSelectionConfirmed(false); setSelectedCandidate('');
    setDocumentDraft(prev => key === 'documentType' && value === 'payment_invoice'
      ? { ...prev, documentType: value, invoiceNumber: prev.invoiceNumber || '', invoiceDate: prev.invoiceDate || '', waybillNumber: '', waybillDate: '' }
      : key === 'documentType' && value === 'inventory_act'
        ? { ...prev, documentType:value, supplierInn:'',supplierName:'',buyerInn:'' }
        : { ...prev, [key]: value });
  };
  const editLine = (index, key, value) => {
    setConfirmed(false); setSelectionConfirmed(false); setSelectedCandidate('');
    setDocumentDraft(prev => ({...prev, lines:prev.lines.map((line, i) => i === index ? {...line,[key]:value} : line)}));
  };
  const showQuantity = !requiredDelivery && Boolean(delivery) && !complete && result?.status !== 'match';
  // Without an original the saved shipping details are read-only. With an
  // original, quantity fallback must not silently post the old document day.
  const showDocumentEditor = !delivery || payload.originalUrls.length > 0 || scan.manualEntry;
  const quantityDateBlocked = showDocumentEditor && (!documentDateValid || documentChanged || documentDraft[dateKey] !== initialPayload.document[dateKey]);
  const confirmQuantity = async () => {
    if (!showQuantity || quantityDateBlocked || submitting.current) return;
    const quantity = Number(String(acceptedQty).replace(',', '.'));
    const shipped = Number(delivery.shippedQuantity ?? delivery.plannedQuantity);
    if (!Number.isFinite(quantity) || quantity < 0 || (Number.isFinite(shipped) && shipped >= 0 && quantity > shipped)) {
      setError('Укажите принятое количество не больше отгруженного');
      return;
    }
    submitting.current = true; setBusy(true); setError('');
    const current = generation.current;
    try {
      const response = await fetch(`${API}/supply-deliveries/${delivery.id}/receive`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quantityAcceptance: true, physicalReceiptConfirmed: true,
          receivedQuantity: quantity, qualityStatus,
          ...destinationPayload,
        }),
      });
      const data = await readApiJson(response);
      const matchingDelivery = String(data?.delivery?.id) === String(delivery.id);
      requireReceipt(response, data, (!data?.delivery || matchingDelivery) &&
        (quantity > 0 ? positiveId(data?.invoiceId) : matchingDelivery || data?.alreadyReceived === true));
      if (current !== generation.current) return;
      try { if (draftKey) sessionStorage.removeItem(draftKey); } catch { /* private mode */ }
      setComplete(true); onConfirmed?.(data);
    } catch (err) { if (current === generation.current) setError(err.message || SERVER_REJECTED_MESSAGE); }
    finally { submitting.current = false; if (current === generation.current) setBusy(false); }
  };
  const manualTotal = (documentDraft.lines || []).reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.price || 0), 0);
  const canChooseNoSupplier = !initialPayload.project && !initialPayload.sourceSupplierInvoiceId && !initialPayload.selectedBatchId;
  const fromSupplier = documentDraft.documentType !== 'inventory_act';
  return <section className="receipt-review" aria-label="Сверка физической приёмки" style={{display:'grid',gap:10,color:'#101828',fontSize:14}}>
    <style>{`.receipt-review input,.receipt-review select,.receipt-review textarea{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1.5px solid #d0d5dd;border-radius:8px;background:#fff;color:#101828;font:inherit}.receipt-review button{margin-top:8px;padding:8px 12px;border-radius:8px;border:1.5px solid #d0d5dd;background:#fff;cursor:pointer}.receipt-review fieldset{border:1.5px solid #eaecf0;border-radius:10px;padding:10px}`}</style>
    <h3>Проверка документа и фактической поставки</h3>
    {showQuantity && <fieldset>
      <legend>Приёмка по количеству</legend>
      {onOptionalScan && <p>Можно принять по количеству или приложить свой экземпляр накладной.</p>}
      <p>{delivery.materialName} · отгружено {delivery.shippedQuantity ?? delivery.plannedQuantity} {delivery.unit}</p>
      <SupplyDestinationField project={deliveryProject} role={actorRole} value={destinationChoice || delivery.deliveryWarehouseTarget}
        onChange={canEditDestination ? setDestinationChoice : undefined} disabled={busy || !!taskId} />
      <p>После подтверждения материал будет оприходован: {directDestination.label}.</p>
      <label>Фактически принято: {delivery.materialName}<input aria-label={`Количество ${delivery.materialName}`} type="number" min="0" step="any" value={acceptedQty} disabled={busy || !!taskId} onChange={event => changeQuantity(event.target.value)}/></label>
      {shortage > 0 && <div>
        <strong>Не хватает {shortage} {delivery.unit}</strong>
        <p>Сверьте НДС по строкам. Нельзя отнести весь налог на часть поставки.</p>
        {taskId ? <p role="status">Бухгалтеру передано поручение №{taskId}. Приход не проведён.</p>
          : projectReceipt && scan.companyId
            ? <button type="button" disabled={busy} onClick={sendShortage}>Передать бухгалтеру на сверку</button>
            : <label>Без объекта поручение создать нельзя. Скопируйте для бухгалтера
                <textarea readOnly onFocus={event => event.target.select()} rows={4}
                  value={'Поставка №' + delivery.id + ' · ' + delivery.materialName + '. Отгружено ' + shippedQty + ' ' + delivery.unit + ', фактически ' + acceptedQty + ' ' + delivery.unit + '. Не хватает ' + shortage + ' ' + delivery.unit + '. Сверьте НДС по строкам.'} />
              </label>}
      </div>}
      <label>Качество: {delivery.materialName}<select aria-label={`Качество ${delivery.materialName}`} value={qualityStatus} disabled={busy || !!taskId} onChange={event => setQualityStatus(event.target.value)}>{['Принято','Частично','Недостача','Брак','Несоответствие'].map(value => <option key={value}>{value}</option>)}</select></label>
      <button type="button" disabled={busy || !!taskId || quantityDateBlocked || String(acceptedQty).trim() === ''} onClick={confirmQuantity}>Подтвердить приёмку</button>
      {!showDocumentEditor && initialPayload.document.waybillDate && <p>Дата накладной поставщика: {formatRuDate(initialPayload.document.waybillDate)}</p>}
      {quantityDateBlocked && <p role="status">Проверьте дату документа и выполните сверку. Приёмка по количеству не применяет изменённые реквизиты.</p>}
      {onOptionalScan && <button type="button" disabled={busy} onClick={onOptionalScan}>Сканировать накладную</button>}
    </fieldset>}
    {delivery ? <p>Сканы приёмщика — {payload.originalUrls.length}. Документы поставщика указаны в карточке отгрузки.</p>
      : <p>Оригиналов сохранено: {payload.originalUrls.length}. Распознавание не создаёт приход.</p>}
    {scan.parsed?.recognition?.method === 'pdf_text_ai' && <p role="status">PDF распознан только по тексту. Сверьте все позиции, реквизиты и итоги с оригиналом.</p>}
    {scan.recognitionError && <p role="alert">{scan.recognitionError} Оригиналы сохранены. Перенесите реквизиты и строки вручную, затем повторите проверку.</p>}
    {scan.manualEntry && canChooseNoSupplier && <fieldset>
      <legend>Как принять товар</legend>
      <label><input type="radio" name="manual-receipt-source" checked={fromSupplier} disabled={busy} onChange={() => editDocument('documentType', documentDraft.documentType === 'inventory_act' ? 'delivery_note' : documentDraft.documentType || 'delivery_note')}/> От поставщика (накладная)</label>
      <label><input type="radio" name="manual-receipt-source" checked={!fromSupplier} disabled={busy} onChange={() => editDocument('documentType', 'inventory_act')}/> Без поставщика</label>
    </fieldset>}
    {showDocumentEditor && !complete && !busy && result?.status !== 'existing_receipt' && !(result?.status === 'match' && !remaining.length) && <details open={Boolean(scan.recognitionError) || Boolean(scan.manualEntry) || missingScanDate}>
      <summary>Проверить или исправить распознанные реквизиты и строки</summary>
      <p>Изменения не создают приход. Сверьте данные с оригиналом.</p>
      {missingScanDate && (!documentDateValid
        ? <p role="status">Не удалось распознать дату. Введите дату из оригинала в формате ДД.ММ.ГГГГ.</p>
        : documentChanged && <p role="status">Дата введена. Нажмите «Повторить проверку», чтобы сверить исправленные реквизиты с отгрузкой.</p>)}
      <label>Тип документа<select aria-label="Тип документа" disabled={initialPayload.document.documentType === 'payment_invoice'} value={documentDraft.documentType} onChange={e=>editDocument('documentType',e.target.value)}>
        <option value="">Выберите тип</option><option value="waybill">Накладная</option><option value="delivery_note">Товарная накладная</option><option value="upd">УПД</option><option value="payment_invoice">Счёт на оплату</option>{canChooseNoSupplier && <option value="inventory_act">Акт прихода без поставщика — основной склад</option>}
      </select></label>
      {[...(documentDraft.documentType === 'payment_invoice' ? [['invoiceNumber','Номер счёта'],['invoiceDate','Дата счёта']] : [['waybillNumber','Номер документа'],['waybillDate','Дата документа']]),...(documentDraft.documentType === 'inventory_act' ? [] : [['supplierName','Поставщик'],['supplierInn','ИНН поставщика'],['buyerInn','ИНН покупателя']])].map(([key,label])=>key.endsWith('Date')
        ? <RussianPeriodField key={`${key}-${dateRevision}`} label={label} value={documentDraft[key] || ''} required onValidityChange={onDateValidityChange} onChange={value=>editDocument(key,value)}/>
        : <label key={key} style={{display:'block'}}>{label}<input aria-label={label} value={documentDraft[key] || ''} type="text" onChange={e=>editDocument(key,e.target.value)}/></label>)}
      {documentDraft.lines.map((line,index)=><fieldset key={index}><legend>Строка {index+1}</legend>
        {[['materialName','Материал'],['unit','Единица'],['quantity','Количество по документу'],['price','Цена']].map(([key,label])=><label key={key} style={{display:'block'}}>{label}<input aria-label={`${label} ${index+1}`} type={key==='quantity'||key==='price'?'number':'text'} step="any" value={line[key] ?? ''} onChange={e=>editLine(index,key,e.target.value)}/></label>)}
        <button type="button" onClick={()=>editDocument('lines',documentDraft.lines.filter((_,i)=>i!==index))}>Удалить строку {index+1}</button>
      </fieldset>)}
      <button type="button" onClick={()=>editDocument('lines',[...documentDraft.lines,{materialName:'',unit:'',quantity:''}])}>Добавить строку</button>
      <button type="button" disabled={!payload.originalUrls.length || !documentDateValid} onClick={()=>{if (!documentDateValid) return;generation.current++;setResult(null);setPayload({...initialPayload,document:documentDraft,inventoryOnly:documentDraft.documentType === 'inventory_act',warehouseTarget:initialPayload.project ? 'object':'main'});}}>Повторить проверку</button>
    </details>}
    {paymentDocument && <p>Счёт на оплату не подтверждает поставку. Для приёмки потребуется отдельно загрузить фактическую накладную или УПД.</p>}
    {error && <p role="alert">{error}</p>}
    {payload.originalUrls.length > 0 && !result && !error && <p role="status">Сверяем документ с отгрузками…</p>}
    {complete ? <p role="status">Приёмка подтверждена. Повторное оприходование заблокировано.</p> : result?.status === 'existing_receipt' ? <>
      <p>Документ уже оприходован. Повторное создание прихода заблокировано.</p>
      {(result.receipts || []).map(receipt => <section key={receipt.id}>
        <p>Накладная № {receipt.number} от {formatRuDate(receipt.date) || 'не указана'} · {receipt.project || 'Основной склад'}</p>
        {(receipt.lines || []).map((line, index) => <p key={index}>{line.materialName}: {line.quantity} {line.unit}</p>)}
        {onOpenReceipt && <button type="button" onClick={() => onOpenReceipt(receipt.id)}>Открыть существующий приход #{receipt.id}</button>}
      </section>)}
    </> : result?.status === 'match' && !paymentDocument ? <>
      <p>Накладная № {result.matchedBatch?.waybillNumber} от {formatRuDate(result.matchedBatch?.waybillDate || payload.document.waybillDate) || 'не указана'}. Проверьте каждую строку.</p>
      <p>Поставщик: {result.matchedBatch?.documentParties?.supplier?.fullName || payload.document.supplierInn}. Покупатель: {result.matchedBatch?.documentParties?.buyer?.fullName || payload.document.buyerInn}.</p>
      <p>Объект заявки: {matchedLocation}{result.matchedBatch?.documentParties?.consignee?.deliveryAddress ? ` · ${result.matchedBatch.documentParties.consignee.deliveryAddress}` : ''}</p>
      <SupplyDestinationField project={matchedLocation} role={actorRole} value={destinationChoice || result.matchedBatch?.deliveryWarehouseTarget}
        onChange={canEditDestination ? setDestinationChoice : undefined} disabled={busy} />
      <p>Место приёмки: {matchedDestination.location || matchedLocation}</p>
      {matchedLocation !== (payload.project || 'Основной склад') && <p role="alert">Отгрузка относится к объекту «{matchedLocation}». {destinationMismatch ? 'Выбран другой объект, приёмка заблокирована.' : 'Приход будет оформлен на склад этого объекта. Проверьте место фактической поставки.'}</p>}
      {wrongDelivery && <p role="alert">Накладная относится к другой поставке. Выберите документ для этой поставки.</p>}
      {lines.map(line => <fieldset key={line.id} style={{marginBottom:12}}>
        <legend>{line.materialName} · {line.unit}</legend>
        {line.invoiceProgress && <p>По счёту #{line.invoiceProgress.sourceInvoiceId}: всего {line.invoiceProgress.orderedQuantity}, принято {line.invoiceProgress.acceptedQuantity}, осталось {line.invoiceProgress.remainingQuantity} {line.unit}.</p>}
        <p>Отгружено: {line.shippedQuantity}. {accepted(line) ? `Принято: ${line.receivedQuantity ?? 'не указано'}. Недостача: ${line.receivedQuantity == null ? 'не указана' : Math.max(0, Number(line.shippedQuantity) - Number(line.receivedQuantity))}. Строка закрыта.` : `Ожидает приёмки: ${line.shippedQuantity}.`}</p>
        {accepted(line) ? <>
          {Array.isArray(line.qualityDocuments) && line.qualityDocuments.map(doc => (
            <SupplyFileLink key={doc.url} url={doc.url} fileSrc={value=>API+value}>{qualityDocumentLabels[doc.kind] || 'Документ качества'}</SupplyFileLink>
          ))}
          {Array.isArray(line.receiptOriginalUrls) && line.receiptOriginalUrls.map((url,index)=><SupplyFileLink key={url} url={url} fileSrc={value=>API+value}>Оригинал принятой поставки {index+1}</SupplyFileLink>)}{line.warehouseInvoiceId && <p>Приходная накладная #{line.warehouseInvoiceId} {onOpenReceipt && <button type="button" onClick={() => onOpenReceipt(line.warehouseInvoiceId)}>Открыть приход</button>}</p>}</> : <>
          <label>Фактически принято: {line.materialName}<input type="number" min="0" max={line.shippedQuantity} step="any" value={actual[line.id]?.receivedQuantity ?? ''} onChange={e => change(line.id, 'receivedQuantity', e.target.value)} disabled={busy}/></label>
          <label>Качество: {line.materialName}<select value={actual[line.id]?.qualityStatus || 'Принято'} onChange={e => change(line.id, 'qualityStatus', e.target.value)} disabled={busy}>{['Принято','Частично','Недостача','Брак','Несоответствие'].map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Примечания: {line.materialName}<textarea value={actual[line.id]?.qualityNotes || ''} onChange={e => change(line.id, 'qualityNotes', e.target.value)} disabled={busy}/></label>
          <label>Претензия: {line.materialName}<textarea value={actual[line.id]?.claimDescription || ''} onChange={e => change(line.id, 'claimDescription', e.target.value)} disabled={busy}/></label>
          {canUploadQuality && <fieldset disabled={busy || uploadingQuality}>
            <legend>Документы качества</legend>
            {Object.entries(qualityDocumentLabels).map(([kind, label]) => (
              <label key={kind}>{label}: {line.materialName}
                <input type="file" accept={qualityFileTypes} disabled={(actual[line.id]?.qualityDocuments || []).length >= 10}
                  onChange={event => uploadQualityFile(event, line, kind)} />
              </label>
            ))}
            {(actual[line.id]?.qualityDocuments || []).map(doc => (
              <div key={doc.url}>
                {qualityDocumentLabels[doc.kind]} · {doc.name}
                <button type="button" aria-label={'Убрать ' + doc.name}
                  onClick={() => change(line.id, 'qualityDocuments', actual[line.id].qualityDocuments.filter(item => item.url !== doc.url))}>
                  Убрать
                </button>
              </div>
            ))}
          </fieldset>}
        </>}
      </fieldset>)}
      {remaining.length ? <><p>Недостача окончательна для этой отгрузки. Допоставка оформляется новой отгрузкой.</p><label><input type="checkbox" checked={confirmed} disabled={busy || !documentDateValid || documentChanged} onChange={e => setConfirmed(e.target.checked)}/>Подтверждаю: поставка физически прибыла, количество и состояние проверены.</label><button type="button" disabled={!confirmed || !valid || busy || uploadingQuality || destinationMismatch || documentChanged || !documentDateValid} onClick={submit}>Подтвердить фактическую приёмку</button></> : <p>Эта поставка уже принята. Повторная приёмка недоступна.</p>}
    </> : (result?.status === 'ambiguous' || sourceChoice) && candidates.length > 0 ? <>
      <p>{sourceChoice ? 'Выберите отгрузку по счёту. Затем загрузите фактическую накладную или УПД этой поставки.' : 'Найдены несколько отгрузок. Выберите нужную и подтвердите связь с оригиналом документа.'}</p>
      <fieldset><legend>{sourceChoice ? 'Отгрузки по счёту' : 'Подходящие отгрузки'}</legend>
        {candidates.map(candidate => <label key={candidate.id} style={{display:'block',marginBottom:12}}>
          <input type="radio" name="receipt-candidate" value={candidate.id} checked={selectedCandidate === String(candidate.id)} disabled={documentChanged || !documentDateValid || busy} onChange={()=>{setSelectedCandidate(String(candidate.id));setSelectionConfirmed(false);}}/>
          Отгрузка #{candidate.id} · Накладная № {candidate.waybillNumber || 'не указан'} от {formatRuDate(candidate.waybillDate) || 'не указана'}
          {candidate.sourceSupplierInvoiceId && <span> · Счёт {candidate.sourceInvoice?.invoiceNumber || `#${candidate.sourceSupplierInvoiceId}`}{candidate.sourceInvoice?.invoiceDate ? ` от ${formatRuDate(candidate.sourceInvoice.invoiceDate)}` : ''}</span>}
          <span style={{display:'block'}}>Поставщик: {candidate.documentParties?.supplier?.fullName || candidate.documentParties?.supplier?.inn || 'не указан'}. Покупатель: {candidate.documentParties?.buyer?.fullName || candidate.documentParties?.buyer?.inn || 'не указан'}. Объект: {candidate.project || 'Основной склад'}.</span>
          <span style={{display:'block'}}>Склад назначения: {deliveryWarehouse(candidate.project, candidate.deliveryWarehouseTarget).label}.</span>
          {(candidate.lines || []).map((line,index)=><span key={line.id || index} style={{display:'block'}}>{line.materialName}: {line.shippedQuantity} {line.unit}{accepted(line) ? ' · уже принято' : ''}</span>)}
        </label>)}
      </fieldset>
      <label><input type="checkbox" checked={selectionConfirmed} disabled={!chosenCandidate || documentChanged || !documentDateValid || busy} onChange={e=>setSelectionConfirmed(e.target.checked)}/>Подтверждаю выбранную отгрузку и связь с загруженным документом.</label>
      <button type="button" disabled={!canChoose} onClick={chooseCandidate}>{sourceChoice ? 'Загрузить фактическую накладную' : 'Проверить выбранную отгрузку'}</button>
    </> : requiredDelivery && result?.status === 'no_match' ? <p role="alert">Поставка по накладной не найдена. Проверьте реквизиты или загрузите другой оригинал.</p>
    : result?.status === 'no_match' && !paymentDocument && !payload.sourceSupplierInvoiceId && !payload.selectedBatchId ? <><p>{scan.manualEntry ? (documentDraft.documentType === 'inventory_act' ? 'Укажите номер, дату, позиции и количество. Для ручного прихода без поставщика на основной склад файл не обязателен. Подтверждает директор или заместитель; задолженность не создаётся.' : 'Заполните поставщика, позиции и количество. ИНН покупателя не обязателен. Файл можно приложить отдельно.') : 'Связанная отгрузка не найдена. Проверьте реквизиты и оригинал перед созданием отдельного документа.'}</p>{manualTotal > 0 && <p>Сумма строк: {manualTotal.toLocaleString('ru-RU', {minimumFractionDigits:2, maximumFractionDigits:2})} ₽</p>}<button type="button" disabled={!documentDateValid || (!scan.manualEntry && documentDraft !== payload.document)} onClick={() => documentDateValid && onNewDocument?.({ newDocumentConfirmed: true, physicalReceiptConfirmed: Boolean(scan.manualEntry), manualQuantityConfirmed: Boolean(scan.manualEntry) && !payload.originalUrls.length, originalUrls: payload.originalUrls, receiptDocument: scan.manualEntry ? documentDraft : payload.document, totalWithVat: manualTotal || undefined, ...((scan.manualEntry ? documentDraft : payload.document).documentType === 'inventory_act' ? {inventoryOnly:true,accountingRequired:false,syncSupplierInvoice:false,selectedAction:'receive_stock_without_supplier',sourceType:'manual_main_receipt',supplierId:'',supplier:'',supplierName:'',isNewSupplier:false,newSupplierName:'',vat:'Без НДС',manualEntry:true} : {}) })}>{scan.manualEntry ? 'Подтвердить приёмку' : 'Оформить отдельный документ'}</button></> : result && <p role="alert">Требуется проверка: {result.reason || result.message || 'данных недостаточно или найдены несколько отгрузок'}. Приёмка заблокирована, оригиналы сохранены. Нажмите «Принять товар», затем «Вручную»: укажите поставщика, позицию и количество. ИНН покупателя не обязателен.</p>}
    {onDifferentDocument && <button type="button" disabled={busy} onClick={onDifferentDocument}>Другой документ (сбросить черновик)</button>}
    <button type="button" disabled={busy} onClick={onCancel}>Закрыть</button>
  </section>;
}

