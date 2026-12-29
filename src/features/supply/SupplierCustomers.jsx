import React from 'react';
import './supplierCustomerSearch.css';
import useSupplierInbox from './useSupplierInbox';
import Balance from './SupplierBalance';
import { supplierCustomers } from './supplierCustomerProjection';
import { SupplierOrderCards, supplierDocumentUrl } from './SupplierOrders';

export default function SupplierCustomers(props) {
 const inbox=useSupplierInbox(props.API,props.user,true);
 return <SupplierCustomersView {...props} inbox={inbox}/>;
}

export function SupplierCustomersView(props) {
 return <CustomerDirectory key={props.inbox.scope} {...props}/>;
}

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim();

function CustomerDirectory({inbox,C,onOpen,fileSrc,teamContext}) {
 const [query,setQuery]=React.useState('');
 const search=React.useRef(null);
 const backButton=React.useRef(null);
 const previousSelection=React.useRef('');

 const [selected,setSelected]=React.useState('');
 const customers=React.useMemo(()=>{
  const history=supplierCustomers(inbox.requests,inbox.offers,inbox.deliveries,inbox.invoices);
  const extra=(teamContext?.customers||[]).filter(c=>!history.some(h=>String(h.id)===String(c.id)));
  return [...history,...extra.map(c=>({...c,id:String(c.id),requests:[],orders:[],invoices:[],deliveries:[]}))];
 },[inbox.requests,inbox.offers,inbox.deliveries,inbox.invoices,teamContext?.customers]);
 const customer=customers.find(row=>row.id===selected);
 const needle=normalize(query);
 const number=query.trim().match(/^№\s*(\d+)$/);
 const matches=customers.filter(row=>number
  ? String(row.id)===number[1]
  : !needle || normalize(row.name).includes(needle) || String(row.id)===needle);
 React.useLayoutEffect(()=>{
  if (selected && !previousSelection.current) backButton.current?.focus();
  if (!selected && previousSelection.current) search.current?.focus();
  previousSelection.current=selected;
 },[selected]);
 return <section className="supplier-customers supplier-orders" aria-label="Заказчики поставщика" style={{color:C.text}}>
  <h2>Заказчики</h2><p>Компании, от которых вам доступны запросы КП.</p>
  <button type="button" disabled={inbox.status==='loading'} onClick={()=>Promise.allSettled([inbox.reload(),teamContext?.reload?.()])}>Обновить заказчиков</button>
  {inbox.status==='loading' && <p role="status">Загружаем заказчиков и историю…</p>}
  {inbox.status==='error' && <p role="alert">Не удалось загрузить заказчиков: {inbox.error}</p>}
  {inbox.status==='ready' && <>
   {!selected && customers.length>0 && <div className="supplier-customer-search">
    <label>Поиск заказчика
     <input type="search" ref={search} value={query} placeholder="Название или № компании"
      onChange={event=>setQuery(event.target.value)}/>
    </label>
    {query && <button type="button" onClick={()=>{setQuery('');search.current?.focus();}}>Очистить поиск</button>}
    <span role="status">{matches.length ? 'Показано '+matches.length+' из '+customers.length : 'Заказчики не найдены.'}</span>
   </div>}
   {selected && <button className="supplier-customer-back" ref={backButton} type="button" onClick={()=>setSelected('')}>К списку заказчиков</button>}
   <label className="supplier-customer-filter">Заказчик<select aria-label="Выбор заказчика" value={selected} onChange={e=>setSelected(e.target.value)}>
    <option value="">{needle ? 'Результаты поиска' : 'Все заказчики'}</option>{(selected ? customers : matches).map(c=><option key={c.id} value={c.id}>{c.name} · №{c.id}</option>)}
    {selected&&!customer&&<option value={selected}>Заказчик недоступен</option>}
   </select></label>
   {!customers.length && <p>Заказчиков пока нет. Они появятся после адресного запроса КП.</p>}
   {!selected && <div className="supplier-customer-list">{matches.map(c=><article className="supplier-order" key={c.id}>
    <h3>{c.name} · №{c.id}</h3><p>Заявки: {c.requests.length} · Заказы: {c.orders.length} · Счета: {c.invoices.length} · Поставки: {c.deliveries.length}</p>
    <Balance invoices={c.invoices}/>
    <button type="button" onClick={()=>setSelected(c.id)}>Открыть заказчика №{c.id}</button>
   </article>)}</div>}
   {selected&&!customer&&<p role="status">Заказчик больше не входит в доступный вам список.</p>}
   {customer && <div className="supplier-customer-history">
    <h3>{customer.name} · №{customer.id}</h3>
    <strong>Итого по заказчику</strong>
    <Balance invoices={customer.invoices}/>
    <h4>Заявки ({customer.requests.length})</h4>
    {customer.requests.map(r=><article className="supplier-order" key={r.id}><strong>Заявка №{r.id} · {r.material}</strong><p>{r.project} · {r.statusLabel}</p><button type="button" onClick={()=>onOpen(r.id)}>Открыть заявку №{r.id}</button></article>)}
    <h4>Подтверждённые заказы ({customer.orders.length})</h4>
    <SupplierOrderCards showBalance={false} orders={customer.orders} onOpen={onOpen} fileSrc={fileSrc}/>
    {!customer.orders.length&&<p>Подтверждённых заказов пока нет.</p>}
    <h4>Счета и документы поставок</h4>
    {!customer.invoices.length&&!customer.deliveries.length&&<p>Документов и поставок пока нет.</p>}
    {customer.invoices.map(i=><p key={'i'+i.id}>Счёт №{i.invoiceNumber || i.id} · КП №{i.offerId} · {i.status} <Balance invoices={[i]} compact/>{supplierDocumentUrl(i.fileUrl || i.photoUrl,fileSrc)&&<> · <a href={supplierDocumentUrl(i.fileUrl || i.photoUrl,fileSrc)} target="_blank" rel="noopener noreferrer">Документ счёта №{i.invoiceNumber || i.id}</a></>}</p>)}
    {customer.deliveries.map(d=><p key={'d'+d.id}>Поставка №{d.id} · КП №{d.offerId} · {d.materialName} · {d.status}
     {d.project && <> · {d.project}</>}
     {d.waybillNumber && <> · №{d.waybillNumber} {d.waybillDate}</>}
     {d.shippedQuantity != null && <> · Отгружено {d.shippedQuantity} {d.unit}</>}
     {d.receivedQuantity != null && <> · Принято {d.receivedQuantity} {d.unit}</>}
     {d.returnedToSupplierQuantity>0 && <> · Возвращено {d.returnedToSupplierQuantity} {d.unit}</>}
     {d.replacedToSupplierQuantity>0 && <> · Заменено {d.replacedToSupplierQuantity} {d.unit}</>}
     {supplierDocumentUrl(d.documentUrl,fileSrc)&&<> · <a href={supplierDocumentUrl(d.documentUrl,fileSrc)} target="_blank" rel="noopener noreferrer">Накладная №{d.waybillNumber || d.id}</a></>}</p>)}
   </div>}
  </>}
 </section>;
}
