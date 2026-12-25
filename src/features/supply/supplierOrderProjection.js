const list=value=>{if(Array.isArray(value))return value;try{const rows=JSON.parse(value);return Array.isArray(rows)?rows:[];}catch{return [];}};
const key=row=>JSON.stringify([row.materialName || row.name || '',row.unit || '',row.workPackage || row.work_package || 'Основная'].map(v=>String(v).trim().toLowerCase()));
const quantity=value=>{if(value===null || value===undefined || value==='')return null;const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;};
// Stored plan lines use ROUND_HALF_UP at four places before grouping (shipments.py).
// Intl rounds decimal ties without scaling the input by 10000 in binary floating point.
const planFormat = new Intl.NumberFormat('en-US', {useGrouping:false, maximumFractionDigits:4});
function plannedQuantity(value) {
 if (quantity(value) === null) return null;
 const rounded = Number(planFormat.format(value));
 return rounded > 0 && rounded <= 9999999999.9999 ? rounded : null;
}
const same=(a,b)=>a!==undefined && a!==null && b!==undefined && b!==null && String(a)===String(b);
const linked=(row,offer,request)=>same(row.offerId,offer.id) && same(row.companyId,request.companyId) && (!row.requestId || same(row.requestId,request.id)) && (!row.supplierId || same(row.supplierId,offer.supplierId));
const clean=n=>Math.round(n*1000000)/1000000;
export function supplierOrders(requests,offers,deliveries,invoices) {
 return offers.filter(offer=>offer.status==='Утверждено').flatMap(offer=>{
  const request=requests.find(r=>same(r.id,offer.requestId)&&same(r.companyId,offer.companyId));
  if(!request)return [];
  const candidates=deliveries.filter(d=>same(d.offerId,offer.id));
  const shipments=candidates.filter(d=>linked(d,offer,request));
  let review=candidates.length!==shipments.length;
  let items=list(offer.awardedItemsJson || request.itemsJson || request.items);
  if(!items.length)items=[request];
  const grouped=new Map();
  for(const item of items){
   if(!item || typeof item!=='object'){review=true;continue;}
   const row={...item,unit:item.unit || request.unit || '',workPackage:item.workPackage || request.workPackage || ''};
   const q=plannedQuantity(item.quantity);
   if(q===null || !(row.materialName || row.name)){review=true;continue;}
   const id=key(row);const previous=grouped.get(id);
   grouped.set(id,{...row,ordered:clean((previous?.ordered || 0)+q)});
  }
  const lines=[...grouped].map(([id,item])=>{
   const matching=shipments.filter(d=>key(d)===id);
   let shipped=0,received=0,inTransit=0,returned=0,returnedGross=0,replaced=0;
   for(const d of matching){
    if(!['Отгружено','В пути','Доставлено','Принято','Проблема','Принято с замечаниями'].includes(d.status))review=true;
    const s=quantity(d.shippedQuantity),r=quantity(d.receivedQuantity ?? 0);
    if(s===null || r===null || r>s){review=true;continue;}
    if(r>0 && !d.receivedAt && !['Принято','Проблема','Принято с замечаниями'].includes(d.status))review=true;
    if(!d.replacementClaimId)shipped+=s;
    // A handover is separate from the original fulfilment. It does not entitle
    // the supplier to ship the same quantity again or imply a cash refund.
    const accepted=['Брак','Несоответствие'].includes(d.qualityStatus) ? 0 : r;
    const back=quantity(d.returnedToSupplierQuantity ?? 0);
    const restored=quantity(d.replacedToSupplierQuantity ?? 0);
    const outstanding=back===null || restored===null ? null : back-restored;
    if(back===null || restored===null || restored>back || outstanding>accepted)review=true;
    else {returnedGross+=back;replaced+=restored;returned+=outstanding;}
    received+=accepted;
    if(!['Принято','Проблема','Принято с замечаниями'].includes(d.status) && !d.receivedAt)inTransit+=Math.max(0,s-r);
    if(['Проблема','Принято с замечаниями'].includes(d.status) && !d.claimResolved)review=true;
   }
   if(received>item.ordered+0.000001 || shipped>item.ordered+0.000001)review=true;
   return {...item,materialName:item.materialName || item.name,shipped:clean(shipped),received:clean(received),returned:clean(returned),returnedGross:clean(returnedGross),replaced:clean(replaced),netReceived:clean(received-returned),inTransit:clean(inTransit),toShip:clean(Math.max(0,item.ordered-shipped)),toReceive:clean(Math.max(0,item.ordered-received))};
  });
  if(!lines.length || shipments.some(d=>!grouped.has(key(d))))review=true;
  const complete=lines.length>0 && lines.every(l=>l.toReceive<=0.000001);
  const hasReturns=lines.some(l=>l.returned>0);
  const fullyReturned=complete && lines.every(l=>l.netReceived===0);
  const status=review?'Требует сверки':fullyReturned?'Возвращено полностью':hasReturns?'Частичный возврат':complete?'Принято полностью':lines.some(l=>l.received>0)?'Частично принято':lines.some(l=>l.shipped>0)?'В поставке':'Ожидает отгрузки';
  return [{id:offer.id,request,offer,lines,shipments,documents:invoices.filter(i=>linked(i,offer,request)),status,review}];
 });
}

// A quote can have several shipments. Never guess which receipt a bill refers to.
export function invoiceDelivery(invoice,warehouse,deliveries) {
 const ids=invoice.deliveryIds;
 if (Array.isArray(ids) && (ids.length!==1 || (invoice.deliveryId && !same(ids[0],invoice.deliveryId)))) return null;
 const id=invoice.deliveryId || ids?.[0] || warehouse?.supplyDeliveryId || warehouse?.supply_delivery_id;
 const offer=invoice.offerId || invoice.offer_id;
 const request=invoice.requestId || invoice.request_id;
 const company=invoice.companyId || invoice.company_id;
 const supplier=invoice.supplierId || invoice.supplier_id;
 if (!company || !(id || offer)) return null;
 const matches=deliveries.filter(d=>same(d.companyId ?? d.company_id,company)
   && (!id || same(d.id,id)) && (!offer || same(d.offerId ?? d.offer_id,offer))
   && (!request || same(d.requestId ?? d.request_id,request))
   && (!supplier || same(d.supplierId ?? d.supplier_id,supplier)));
 return matches.length===1 ? matches[0] : null;
}

export function invoiceShipments(invoice,deliveries) {
 if (!Array.isArray(invoice.deliveryIds) || invoice.deliveryIds.length<2) return [];
 return invoice.deliveryIds.map(id=>invoiceDelivery({...invoice,deliveryIds:[id],deliveryId:id},null,deliveries));
}

// The order may have changed while the shipment form was open.
export function shipmentLimits(items, order) {
 const available = new Map(order?.lines.map(line => [key(line), line.toShip]));
 const lines = items.map(item => {
  const limit = available.get(key(item)) ?? 0;
  const value = quantity(item.shippedQuantity);
  let error = '';
  if (value === null) error = 'Укажите количество от 0 до ' + limit + ' ' + item.unit;
  else if (value > limit) error = 'Можно отгрузить не больше ' + limit + ' ' + item.unit;
  else if (Number(value.toFixed(4)) !== value) error = 'Укажите не более четырёх знаков после запятой';
  return { limit, error };
 });
 let message = '';
 if (!order || order.review || !order.documents.some(i => i.status && !['Черновик','Аннулирован'].includes(i.status))) {
  message = 'Проверьте заказ и счёт перед отгрузкой.';
 } else if (!lines.some(line => line.error) && !items.some(item => Number(item.shippedQuantity) > 0)) {
  message = 'Укажите количество хотя бы для одной позиции. Чтобы пропустить позицию, введите 0.';
 }
 return { lines, message, blocked: Boolean(message) || lines.some(line => line.error) };
}
