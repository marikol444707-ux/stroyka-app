import React,{useEffect,useState} from 'react';
import Review from './Review';
import '../payments/CashDesk.css';
import './SabyExchange.css';

const version='2025-11-25';

function connect(API,companyId,projectId,signal) {
  const path=API+'/company-documents/saby/'+companyId+'/'+projectId+'/mcp';
  let seq=0;
  const send=async(method,params={},notify=false)=>{
    const id=notify?undefined:++seq;
    const res=await fetch(path,{method:'POST',signal,cache:'no-store',
      headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId),'Content-Type':'application/json',
        'MCP-Protocol-Version':version,Accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',method,params,id})});
    if(notify && res.status===202) return;
    const data=await res.json().catch(()=>null);
    if(!res.ok || !data?.result || data.id!==id || data.jsonrpc!=='2.0')
      throw new Error(typeof data?.detail==='string'?data.detail:'Не удалось прочитать данные объекта');
    return data.result;
  };
  let ready;
  async function start() {
    const hello=await send('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'stroyka-director',version:'1.0'}});
    if(hello.protocolVersion!==version || !hello.capabilities?.tools) throw new Error('Обновите страницу помощника');
    await send('notifications/initialized',{},true);
  }
  return async(name,args)=>{
    if(!ready) ready=start();
    await ready;
    const data=await send('tools/call',{name,arguments:args});
    if(data.isError || !data.structuredContent) throw new Error(data.content?.[0]?.text || 'Не удалось сверить XML');
    return data.structuredContent;
  };
}

function Invoices({API,companyId,projectId}) {
  const [session,setSession]=useState(null);
  const [page,setPage]=useState(null);
  const [picked,pick]=useState('');
  const [report,setReport]=useState(null);
  const [error,fail]=useState('');
  const [busy,setBusy]=useState(false);
  const [retry,reload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const signal=controller.signal;
    const call=connect(API,companyId,projectId,signal);
    setSession({call,signal});setBusy(true);fail('');setPage(null);pick('');setReport(null);
    call('list_documents',{}).then(result=>{
      if(!signal.aborted) setPage(result);
    }).catch(e=>{if(!signal.aborted) fail(e.message);})
      .finally(()=>{if(!signal.aborted) setBusy(false);});
    return ()=>controller.abort();
  },[API,companyId,projectId,retry]);

  async function request(item,basis='net') {
    if(!session || busy) return;
    fail('');setBusy(true);
    const {signal,call}=session;
    try {
      if(item) {
        setReport(null);
        const next=await call('compare_invoice',{item_id:Number(item),basis});
        if(!signal.aborted) setReport(next);
      } else {
        const next=await call('list_documents',{before:page.before});
        if(!signal.aborted) setPage({...next,rows:[...page.rows,...next.rows]});
      }
    } catch(e) {
      if(!signal.aborted) fail(e.message);
    } finally {
      if(!signal.aborted) setBusy(false);
    }
  }

  return <>
    {busy && <div role="status">Читаю журнал объекта…</div>}
    {error && <div role="alert">{error} <button type="button" disabled={busy} onClick={()=>reload(retry+1)}>Обновить список</button></div>}
    {page && (!page.rows.length?<p>В журнале ещё нет входящих XML. Проверьте привязку документа в бухгалтерии.</p>:<>
      <label>Документ из журнала
        <select value={picked} disabled={busy} onChange={e=>{
          const value=e.target.value;pick(value);setReport(null);fail('');
          if(value) request(value);
        }}>
          <option value="">Выберите УПД</option>
          {page.rows.map(d=><option key={d.id} value={d.id}>№{d.number} · {d.doc_date} · {d.party} · запись {d.id}</option>)}
        </select>
      </label>
      {page.before && <button type="button" disabled={busy} onClick={()=>request(null)}>Загрузить более ранние документы</button>}
    </>)}
    {report && <Review report={report} busy={busy} onChange={basis=>request(picked,basis)}/>}
  </>;
}

export default function DirectorInvoices({API='',companyId,projects=[]}) {
  const [selected,select]=useState('');
  const options=projects.filter(p=>Number(p.companyId)===companyId && p.id>0 && !p.archived);
  const project=options.find(p=>String(p.id)===selected);
  return <section className="finance-desk saby saby-director" aria-label="УПД в помощнике директора">
    <h3>Какие материалы дороже сметы?</h3>
    {!companyId?<p>Выберите одну компанию для сверки УПД.</p>:<>
      <p>Покажу цены, превышения и совпадения с заявками по одному документу из журнала СБИС.</p>
      <label>Объект для проверки
        <select value={project?selected:''} onChange={e=>select(e.target.value)}>
          <option value="">Выберите объект</option>
          {options.map(p=><option key={p.id} value={p.id}>{p.name} · №{p.id}</option>)}
        </select>
      </label>
      {project && <Invoices key={companyId+'/'+project.id} {...{API,companyId}} projectId={project.id}/>}
    </>}
  </section>;
}
