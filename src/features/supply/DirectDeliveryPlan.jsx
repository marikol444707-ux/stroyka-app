import React, { useState } from 'react';
import { docEsc } from '../../utils/documentFormatUtils';
import { activeDestination, quantityUnits } from '../warehouse/distributionCommands';
import { supplierOrders } from './supplierOrderProjection';

const same = (a, b) => /^[1-9]\d*$/.test(String(a)) && String(a) === String(b);
const allowed = ['директор', 'зам_директора', 'снабженец'];
const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:4});
const label = line => [line.materialName, line.workPackage, line.unit].filter(Boolean).join(' · ');
const empty = () => ({projectId:'', address:'', quantities:[]});

// A warehouse issue requires an existing lot. This form only plans direct delivery
// from the awarded order before dispatch and never calls the stock or payment APIs.
export default function DirectDeliveryPlan(props) {
  const { companyContext: context, user, invoice, invoices, requests, offers, deliveries, projects, showPreview } = props;
  const companyId = Number(context?.selectedCompanyId);
  const membership = context?.companies?.find(c => same(c.companyId, companyId));
  if (context?.mode !== 'company' || context.loading || context.error || context.readOnly ||
      !membership || membership.active === false || membership.companyActive === false || membership.readOnly ||
      !allowed.includes(membership.role) || !user?.id || user.supportDataSession || !same(invoice.companyId, companyId) ||
      !invoice.id || !invoice.offerId || !invoice.requestId || !invoice.supplierId || typeof showPreview !== 'function' ||
      !['Утверждён','Частично оплачен','Оплачен'].includes(invoice.status) || invoice.deliveryId ||
      invoice.deliveryIds?.length || invoice.warehouseInvoiceId || invoice.receivedAt || !Array.isArray(deliveries)) return null;

  const forOffer = row => same(row.companyId, companyId) && same(row.offerId, invoice.offerId);
  if (deliveries.some(forOffer) || invoices.some(row => forOffer(row) && !same(row.id, invoice.id)
      && !['Черновик','Аннулирован'].includes(row.status))) return null;
  const request = requests?.find(r => same(r.id, invoice.requestId) && same(r.companyId, companyId));
  const offer = offers?.find(o => same(o.id, invoice.offerId) && same(o.companyId, companyId)
    && same(o.requestId, invoice.requestId) && same(o.supplierId, invoice.supplierId));
  if (!request || !offer) return null;

  // Do not let a malformed award silently fall back to the entire request.
  const source = offer.awardedItemsJson ?? request.itemsJson ?? request.items;
  if (offer.awardedItemsJson === '') return null;
  if (source != null && source !== '') {
    try {
      const items = typeof source === 'string' ? JSON.parse(source) : source;
      if (!Array.isArray(items) || (offer.awardedItemsJson != null && !items.length)) return null;
    } catch { return null; }
  }
  const [order] = supplierOrders([request], [offer], [], []);
  if (!order || order.review || order.lines.some(line => !String(line.materialName).trim() || !String(line.unit).trim() || !quantityUnits(line.ordered))) return null;
  const destinations = (projects || []).filter(p => p.name && activeDestination(p, companyId));
  const identity = [user.id, companyId, invoice.id, offer.id, invoice.supplierId,
    order.lines.map(line => [line.materialName, line.workPackage, line.unit, line.ordered])];
  return <PlanForm key={JSON.stringify(identity)} {...props} lines={order.lines} destinations={destinations}/>;
}

function allocation(value) {
  if (!value) return 0;
  return /^\d+(?:[.,]\d{1,4})?$/.test(value) ? quantityUnits(value.replace(',', '.')) : null;
}

function planDocument(invoice, lines, stops) {
  const rows = stops.map(stop => {
    const items = lines.map((line, i) => stop.amounts[i] > 0
      ? '<tr><td>'+docEsc(label(line))+'</td><td>'+number.format(stop.amounts[i]/1e6)+'</td></tr>' : '').join('');
    return '<h3>'+docEsc(stop.project.name)+'</h3><p>'+docEsc(stop.address)+'</p>'+
      '<table style="width:100%"><thead><tr><th>Материал · раздел · ед.</th><th>Количество</th></tr></thead><tbody>'+items+'</tbody></table>';
  });
  return '<h2>План прямой доставки</h2><p>Счёт № '+docEsc(invoice.invoiceNumber || invoice.id)+
    ' · '+docEsc(invoice.supplierName)+' · Заявка № '+docEsc(invoice.requestId)+' · КП № '+docEsc(invoice.offerId)+
    '</p>'+rows.join('')+'<h3>Всего по заказу</h3>'+lines.map(line =>
      '<p>'+docEsc(label(line))+' — '+number.format(line.ordered)+'</p>').join('')+
    '<p>План не подтверждает отгрузку или приёмку.</p>';
}

function PlanForm({ destinations, lines, showPreview, invoice, C, inp, btnG }) {
  const [rows, setRows] = useState([empty()]);
  const update = (i, patch) => setRows(current => current.map((row, j) => i === j ? {...row,...patch} : row));
  const stops = rows.map(row => ({
    project: destinations.find(p => same(p.id, row.projectId)),
    address: row.address.trim(),
    amounts: lines.map((_, i) => allocation(row.quantities[i])),
  }));
  const left = lines.map((line, i) => {
    let balance = quantityUnits(line.ordered);
    for (const stop of stops) {
      if (stop.amounts[i] == null) return null;
      balance -= stop.amounts[i];
      if (!Number.isSafeInteger(balance)) return null;
    }
    return balance;
  });
  const complete = new Set(rows.map(row => row.projectId)).size === rows.length && left.every(value => value === 0) &&
    stops.every(stop => stop.project && stop.address && stop.amounts.some(q => q > 0));
  const field = {...inp, minWidth:0, width:'100%', boxSizing:'border-box', marginBottom:0};
  return (
    <details style={{fontSize:13, marginTop:6, overflowWrap:'anywhere'}}>
      <summary style={{cursor:'pointer', padding:'8px 0', color:C.accent}}>Распределить по адресам</summary>
      <p>План до отгрузки. Сохраните его через печать до выхода из счёта. Приход и оплата не изменятся.</p>
      {rows.map((row, i) => (
        <fieldset key={i} style={{minWidth:0, border:'1px solid '+C.border, borderRadius:8, margin:'8px 0'}}>
          <legend>Доставка {i+1}</legend>
          <label>Объект<select style={field} value={stops[i].project ? row.projectId : ''} onChange={event => {
            const projectId = event.target.value;
            const project = destinations.find(p => same(p.id, projectId));
            update(i, {projectId, address:project?.address || ''});
          }}>
            <option value="">Выберите объект</option>
            {destinations.map(p => <option key={p.id} value={p.id}
              disabled={rows.some((other, j) => i !== j && same(p.id, other.projectId))}>{p.name} · №{p.id}</option>)}
          </select></label>
          <label>Адрес доставки<input style={field} disabled={!stops[i].project}
            value={stops[i].project ? row.address : ''} onChange={e => update(i,{address:e.target.value})}/></label>
          {lines.map((line, j) => <label key={j} style={{display:'block',marginTop:6}}>{label(line)}
            <input style={field} type="text" inputMode="decimal" placeholder="0" value={row.quantities[j] || ''}
              aria-invalid={stops[i].amounts[j] == null} onChange={e => {
                const quantities = [...row.quantities];
                quantities[j] = e.target.value;
                update(i,{quantities});
              }}/>
          </label>)}
          {rows.length>1 && <button type="button" style={btnG} onClick={() => setRows(rows.filter((_, j) => i !== j))}>Убрать адрес</button>}
        </fieldset>
      ))}
      {rows.length < destinations.length && <button type="button" style={btnG} onClick={() => setRows([...rows,empty()])}>Добавить адрес</button>}
      <div role="status" style={{margin:'8px 0'}}>
        {lines.map((line, i) => <div key={i} style={{color:left[i] === 0 ? C.success : C.warning}}>
          {label(line)} · заказано {number.format(line.ordered)} · {left[i] === null ? 'Проверьте количество (до 4 знаков после запятой)'
            : left[i] === 0 ? 'Распределено полностью'
            : (left[i] > 0 ? 'Осталось ' : 'Превышение ')+number.format(Math.abs(left[i])/1e6)}
        </div>)}
        {!destinations.length ? 'Нет доступных объектов' : !complete && 'Для каждого адреса выберите объект, заполните адрес и распределите весь заказ.'}
      </div>
      <button type="button" disabled={!complete} style={btnG}
        onClick={() => showPreview(planDocument(invoice,lines,stops),'План прямой доставки')}>Печать плана</button>
    </details>
  );
}
