import SupplierBalance from './SupplierBalance';
import React from 'react';
import SupplierDocumentButton from '../uploads/SupplierDocumentButton';
import useSupplierInbox from './useSupplierInbox';
import { supplierOrders } from './supplierOrderProjection';

export function supplierDocumentUrl(value,fileSrc) {
 if(!value)return null;
 try{const url=new URL(fileSrc ? fileSrc(value) : value,window.location.origin);return ['https:','http:'].includes(url.protocol)?url.href:null;}catch{return null;}
}
export default function SupplierOrders(props) {
 const inbox=useSupplierInbox(props.API,props.user,true);
 return <SupplierOrdersView {...props} inbox={inbox}/>;
}

export function SupplierOrdersView({inbox,C,onOpen,fileSrc}) {
 const orders=React.useMemo(()=>supplierOrders(inbox.requests,inbox.offers,inbox.deliveries,inbox.invoices),[inbox.requests,inbox.offers,inbox.deliveries,inbox.invoices]);
 return <section className="supplier-orders" aria-label="Подтверждённые заказы" style={{color:C.text}}>
  <h2>Заказы</h2><p>Подтверждённые КП и остаток по каждой позиции.</p>
  <button type="button" onClick={inbox.reload} disabled={inbox.status==='loading'}>Обновить заказы</button>
  {inbox.status==='loading' && <p role="status">Загружаем заказы и поставки…</p>}
  {inbox.status==='error' && <p role="alert">Не удалось загрузить заказы: {inbox.error}</p>}
  {inbox.status==='ready' && !orders.length && <p>Подтверждённых заказов пока нет.</p>}
  {inbox.status==='ready' && <SupplierOrderCards orders={orders} onOpen={onOpen} fileSrc={fileSrc}/>}
 </section>;
}

export function SupplierOrderCards({orders,onOpen,fileSrc,showBalance=true}) {
 return <>
  {orders.map(order=><article className="supplier-order" key={order.id}>
   <div className="supplier-order-heading"><h3>Заказ по КП №{order.id} · заявка №{order.request.id}</h3><strong>{order.status}</strong></div>
   <p>{order.request.companyName || 'Компания'}{order.request.companyId && ' №'+order.request.companyId} · {order.request.project || 'Объект не указан'}</p>
   <p>Условия: {order.offer.paymentTerms || 'Не указаны'} · срок поставки: {order.offer.deliveryDays ?? 'Не указан'} дн. · сумма КП: {order.offer.totalPrice ?? 'Не указана'} ₽</p>
   {showBalance && <SupplierBalance invoices={order.documents || []} />}
   {order.review && <p role="status">Данные поставок требуют сверки. Остаток не подтверждён.</p>}
   <div className="supplier-order-lines">{order.lines.map((line,index)=><div key={index}>
    <h4>{line.materialName} · {line.unit}{line.workPackage?' · '+line.workPackage:''}</h4>
    <dl>{[['Заказано',line.ordered],['Отгружено',line.shipped],['Принято',line.received],
      ...(!order.review && (line.returnedGross>0 || line.returned>0) ? [['Возвращено',line.returnedGross ?? line.returned], ...(line.replaced>0 ? [['Заменено',line.replaced]] : []), ['Принято за вычетом возврата',line.netReceived]] : []),
      ['Осталось отгрузить',line.toShip],['В пути',line.inTransit],['Осталось принять',line.toReceive]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{order.review && ['Осталось отгрузить','В пути','Осталось принять'].includes(label)?'Требует сверки':value}</dd></div>)}</dl>
   </div>)}</div>
   {order.lines.some(l=>l.toReceive>0) && order.shipments.some(d=>d.receivedAt || ['Принято','Проблема','Принято с замечаниями'].includes(d.status)) && <p>Остаток к отгрузке можно отправить новой партией по этому КП. Недостача и брак разбираются по претензии.</p>}
   <details><summary>Поставки и документы ({order.shipments.length + order.documents.length})</summary>
    {order.shipments.map(d=><p key={'d'+d.id}>Поставка №{d.id} · {d.materialName} · {d.status}
      {d.returnedToSupplierQuantity>0 && <> · Возвращено {d.returnedToSupplierQuantity} {d.unit}</>}
      {d.replacedToSupplierQuantity>0 && <> · Заменено {d.replacedToSupplierQuantity} {d.unit}</>}
      {supplierDocumentUrl(d.documentUrl,fileSrc) && <> · <a href={supplierDocumentUrl(d.documentUrl,fileSrc)} target="_blank" rel="noopener noreferrer">Накладная {d.waybillNumber || d.id}</a></>}</p>)}
    {order.documents.map(i=><p key={'i'+i.id}>Счёт №{i.invoiceNumber || i.id} · {i.status}{supplierDocumentUrl(i.fileUrl,fileSrc) && <> · <SupplierDocumentButton url={i.fileUrl} fileSrc={fileSrc} label="Открыть счёт"/></>}</p>)}
    {!order.shipments.length && !order.documents.length && <p>Поставок и документов пока нет.</p>}
   </details>
   <button type="button" onClick={()=>onOpen(order.request.id)}>Открыть заявку и действия</button>
  </article>)}
 </>;
}
