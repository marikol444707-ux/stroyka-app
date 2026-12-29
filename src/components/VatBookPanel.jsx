import React, {useLayoutEffect,useRef,useState} from 'react';
import {API} from '../api';
import {statementToday} from '../utils/print/signedStatements';
import {bookRates,rateLabel,vatBookRows} from '../utils/print/vatBook';
import {paymentLabel} from '../utils/paymentMoney';

const input={maxWidth:'100%',boxSizing:'border-box',padding:8,borderRadius:6,border:'1px solid #94a3b8'};

export default function VatBookPanel({companyId,card,button,build,showPreview}) {
  const today=statementToday();
  const quarter=1+3*Math.floor((Number(today.slice(5,7))-1)/3);
  const [from,setFrom]=useState(today.slice(0,5)+String(quarter).padStart(2,'0')+'-01');
  const [to,setTo]=useState(today);
  const [rates,setRates]=useState({});
  const [report,setReport]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const pending=useRef(null);
  useLayoutEffect(()=>{
    setRates({});
    setReport(null);
    setBusy(false);
    setError(false);
    return ()=>{
      pending.current?.abort();
      pending.current=null;
    };
  },[companyId,from,to]);

  async function load() {
    if(pending.current) return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);
    setError(false);
    setReport(null);
    setRates({});
    const read=async path=>{
      const response=await fetch(API+path,{
        headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)},
        cache:'no-store',signal:controller.signal,
      });
      if(!response.ok) throw new Error('load');
      return response.json();
    };
    try {
      const [supplierInvoices,projectDocuments]=await Promise.all([read('/supplier-invoices'),read('/project-documents')]);
      if(controller.signal.aborted) return;
      const sources={companyId,supplierInvoices,projectDocuments};
      const {sales,purchases}=vatBookRows(from,to,sources);
      setReport({sources,sales,purchases});
    } catch {
      if(!controller.signal.aborted) setError(true);
    } finally {
      if(pending.current===controller) {
        pending.current=null;
        setBusy(false);
      }
    }
  }

  return <details style={{...card,marginBottom:8,padding:12,overflowWrap:'anywhere'}}>
    <summary style={{cursor:'pointer',fontWeight:600}}>Книга НДС · вся компания</summary>
    <p>Внутренняя сверка по счетам поставщиков и подписанным КС-2 заказчика по всем объектам компании. Справки КС-3 и выплаты исполнителям в расчёт не входят.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:10,alignItems:'end'}}>
      <label>С <input type="date" style={input} value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>По <input type="date" style={input} value={to} onChange={e=>setTo(e.target.value)}/></label>
      <button type="button" style={button} disabled={busy || !from || !to || from>to} onClick={load}>
        {busy?'Загружаем…':'Сверить документы'}
      </button>
    </div>
    {from>to && <p role="alert">Проверьте даты периода.</p>}
    {error && <p role="alert">Не удалось сверить документы. Проверьте доступ, даты, суммы и подписанные экземпляры КС-2.</p>}
    {report && <>
      <p>Счетов поставщиков — {report.purchases.length}. Подтверждённых КС-2 — {report.sales.length}.</p>
      {report.sales.length>0 && <p>Выберите ставку для каждой суммы с НДС. Сумма акта не меняется.</p>}
      {report.sales.map(item=><label key={item.id} style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:10,alignItems:'center'}}>
        <span>КС-2 № {item.number} от {item.date} · {item.project} · {item.party} · <span style={{whiteSpace:'nowrap',overflowWrap:'normal'}}>{paymentLabel(item.amount)} ₽</span></span>
        <select style={input} value={rates[item.id] || ''} onChange={e=>setRates({...rates,[item.id]:e.target.value})}>
          <option value="">Выберите ставку</option>
          {bookRates.map(rate=><option key={rate} value={rate}>{rateLabel(rate)}</option>)}
        </select>
      </label>)}
      <button type="button" style={button} disabled={(!report.sales.length && !report.purchases.length) ||
        report.sales.some(item=>!bookRates.includes(rates[item.id]))}
        onClick={()=>showPreview(build(from,to,{...report.sources,rates}),'Сверка НДС · '+from+' — '+to)}>
        Предпросмотр книги НДС
      </button>
    </>}
  </details>;
}
