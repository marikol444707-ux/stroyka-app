import React from 'react';
import { hasProblem, hasReceipt } from '../../utils/deliveryReceipt';
import { supplierOrders } from './supplierOrderProjection';

const validId = value => /^[1-9]\d*$/.test(String(value));
const same = (a, b) => validId(a) && String(a) === String(b);
const isQuantity = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== ''))
  && Number.isFinite(Number(value)) && Number(value) >= 0;
const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
const qty = (value, unit) => isQuantity(value) ? [format.format(value), unit].filter(Boolean).join(' ') : '—';

function receipt(row) {
  const done = hasReceipt(row) || row.status === 'Принято с замечаниями';
  if (!done) return ['В пути', 'Отгружено', 'Доставлено'].includes(row.status) ? 0 : null;
  if (['Брак', 'Несоответствие'].includes(row.qualityStatus)) return 0;
  return isQuantity(row.receivedQuantity) ? Number(row.receivedQuantity) : null;
}

function Shipment({ row, C }) {
  const recipient = row.documentParties?.consignee;
  const accepted = receipt(row);
  const shipped = row.shippedQuantity;
  const remaining = accepted !== null && isQuantity(shipped) && shipped >= accepted
    ? Math.max(0, shipped - accepted) : null;
  const problem = hasProblem(row) || row.status === 'Принято с замечаниями';
  const balanceLabel = row.claimResolved ? 'Не принято из партии' : 'Осталось принять';
  return (
    <li style={{marginTop:8, borderTop:'1px solid '+C.border, paddingTop:6}}>
      <b>{recipient?.companyName || row.project || 'Получатель не указан'}</b>
      {' · '}{recipient?.deliveryAddress || 'Адрес не подтверждён'}
      <div>{row.materialName} · {row.replacementClaimId ? 'Замена' : 'Поставка'} №{row.id} · {row.status}</div>
      <div>Отгружено {qty(shipped, row.unit)} · Принято {qty(accepted, row.unit)} · {balanceLabel} {qty(remaining, row.unit)}</div>
      {problem && <div style={{color:C.warning}}>{row.qualityStatus || 'Расхождение'} · {row.claimResolved ? 'Урегулировано' : 'Требует сверки'}</div>}
      {remaining === null && <div>Нужно уточнить количество</div>}
    </li>
  );
}

export default function InvoiceDeliveryProgress({ C, invoice, invoices, companyId, offers, requests, deliveries }) {
  if (!Array.isArray(deliveries) || ![invoice.id, invoice.companyId, invoice.supplierId, invoice.offerId, invoice.requestId].every(validId)
    || (companyId != null && !same(companyId, invoice.companyId))) return null;

  const matches = (row, offerId = row.offerId) => same(row.companyId, invoice.companyId) && same(row.supplierId, invoice.supplierId)
    && same(row.requestId, invoice.requestId) && same(offerId, invoice.offerId);
  const offer = offers?.find(o => matches(o, o.id));
  const request = requests?.find(r => same(r.id, invoice.requestId) && same(r.companyId, invoice.companyId));
  // The internal invoice list projects one recent deliveryId, not all shipments.
  // Never use that ID or a shared request alone to infer an invoice's recipients.
  const multiple = invoices.some(other => matches(other) && !same(other.id, invoice.id)
    && !['Аннулирован', 'Черновик'].includes(other.status));
  const candidates = deliveries.filter(row => matches(row));
  const seen = new Set();
  const rows = candidates.filter(row => {
    const doc = row.documentParties;
    if (!validId(row.id) || doc?.reviewRequired || (doc && (!matches(doc) || !same(doc.deliveryId, row.id)))) return false;
    if (seen.has(String(row.id))) return false;
    seen.add(String(row.id));
    if (doc?.sourceInvoiceId != null) return same(doc.sourceInvoiceId, invoice.id);
    return !multiple && !['Аннулирован', 'Черновик'].includes(invoice.status);
  });
  const uncertain = multiple || rows.length !== candidates.length || rows.some(row =>
    receipt(row) === null || !isQuantity(row.shippedQuantity) || receipt(row) > row.shippedQuantity);
  const byOffer = rows.some(row => row.documentParties?.sourceInvoiceId == null);
  // plannedQuantity repeats the whole order line on each partial shipment.
  const order = !uncertain && rows.length && offer && request
    ? supplierOrders([request], [offer], rows.map(row => ({...row, receivedQuantity:receipt(row)})), [])[0] : null;

  return (
    <details style={{marginTop:8, fontSize:13, lineHeight:1.5, color:C.text, overflowWrap:'anywhere'}}>
      <summary style={{cursor:'pointer', padding:'6px 0', color:C.accent}}>
        Заявка №{invoice.requestId} · Поставки по КП №{invoice.offerId}{rows.length ? ' ('+rows.length+')' : ''}
      </summary>
      {Number(offer?.deliveryDays)>0 && <div>Срок по КП · {offer.deliveryDays} дн.</div>}
      {byOffer && <div>Показаны отгрузки по КП. Прямая привязка к счёту есть не у всех поставок.</div>}
      {order && !order.review && order.lines.map((line, index) => (
        <div key={index}>
          <b>{line.materialName}</b> · Заказано {qty(line.ordered, line.unit)} · Принято {qty(line.received, line.unit)} · Осталось по заказу {qty(line.toReceive, line.unit)}
        </div>
      ))}
      {order?.review && <div style={{color:C.warning}}>Итог по заказу требует сверки. Общий остаток не показан.</div>}
      {uncertain && <div style={{color:C.warning}}>Связь поставок со счётом или количество требуют сверки. Общий остаток не показан.</div>}
      {!candidates.length && <div>Нет доступных поставок по этому заказу.</div>}
      {rows.length > 0 && <ul style={{listStyle:'none', margin:0, padding:0}}>
        {rows.map(row => <Shipment key={row.id} row={row} C={C}/>)}
      </ul>}
    </details>
  );
}
