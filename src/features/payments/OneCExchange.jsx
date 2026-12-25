import React,{useEffect,useRef,useState} from 'react';
import {formatRub} from '../../utils/formatMoney';
import {checkedPayments,documentPacket,paymentFile,comparePayments,reconciliationFile,reconciliationSummary} from './oneCFiles';
import './CashDesk.css';

function download(packet,prefix='stroyka') {
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));
  link.href=url;
  link.download=prefix+'-'+packet.companyId+'-'+packet.projectId+'.json';
  document.body.appendChild(link);
  try {link.click();} finally {link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
}

export default function OneCExchange({projects=[],...props}) {
  const [projectId,setProject]=useState('');
  const options=projects.filter(p=>p.id>0 && !p.archived && (!p.companyId || Number(p.companyId)===props.companyId));
  const project=options.find(p=>String(p.id)===projectId);
  return <section className="finance-desk">
    <h2>Обмен с 1С</h2>
    <p>Тестовый формат JSON для отдельной обработки в 1С. Режим включается по выбору бухгалтерии. Автоматической синхронизации нет. В файл входят реквизиты подписанных документов заказчика без сканов.</p>
    <label>Объект<select value={projectId} onChange={e=>setProject(e.target.value)}>
      <option value="">Выберите объект</option>
      {options.map(p=><option key={p.id} value={p.id}>{p.name} · №{p.id}</option>)}
    </select></label>
    {project && <ExchangeProject key={props.companyId+'/'+projectId+'/'+props.role} project={project} {...props}/>}
  </section>;
}

function ExchangeProject({API,companyId,project,role,refreshData}) {
  const [packet,setPacket]=useState(null);
  const [rows,setRows]=useState([]);
  const [source,setSource]=useState([]);
  const [notice,notify]=useState('');
  const [filter,setFilter]=useState('all');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const current=useRef(null);
  const lock=useRef(false);
  const projectId=Number(project.id);
  useEffect(()=>{
    const controller=new AbortController();
    current.current=controller;
    const {signal}=controller;
    async function load() {
      try {
        const res=await fetch(API+'/project-documents',{cache:'no-store',signal});
        if (!res.ok) throw new Error('Не удалось получить документы');
        const data=documentPacket(await res.json(),companyId,projectId);
        if (!signal.aborted) setPacket(data);
      } catch (e) {if (!signal.aborted) setError(e.message);}
    }
    load();
    return ()=>controller.abort();
  },[API,companyId,projectId]);

  async function run(job) {
    if (lock.current) return;
    lock.current=true;
    const {signal}=current.current;
    setBusy(true);setError('');notify('');
    try {await job(signal);}
    catch(e) {if (!signal.aborted) setError(e.message || 'Не удалось проверить оплату');}
    finally {lock.current=false;if (!signal.aborted) setBusy(false);}
  }
  async function exchange(signal,items,action) {
    const response=await fetch(API+'/project-payments/one-c',{method:'POST',signal,cache:'no-store',
      headers:{'Content-Type':'application/json','X-Company-Id':String(companyId),'X-Company-Mode':'company'},
      body:JSON.stringify({projectName:project.name,file:paymentFile(items,packet),...action})});
    const result=await response.json();
    if (!response.ok) throw new Error(typeof result.detail==='string'?result.detail:'Не удалось проверить оплату');
    return result;
  }
  async function check(signal,items) {
    const result=await exchange(signal,items,{action:'preview'});
    if (!signal.aborted) setRows(comparePayments(items,packet,result));
  }
  function preview(event) {
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    run(async signal=>{
      setRows([]);setSource([]);setFilter('all');
      if (file.size>1024*1024) throw new Error('Размер файла оплат не должен превышать 1 МБ');
      let input;
      try {input=JSON.parse(await file.text());} catch {throw new Error('Не удалось прочитать JSON');}
      if (signal.aborted) return;
      const items=checkedPayments(input,packet);
      setSource(items);
      await check(signal,items);
    });
  }
  function record(row,distinctPayment) {
    run(async signal=>{
      const submitted={action:'confirm',confirmed:true,preview:row.check.preview,distinctPayment};
      try {
        const result=await exchange(signal,[row],submitted);
        if (!result.ok || !result.id || result.companyId!==companyId ||
            result.customerActDocumentId!==row.doc.documentId) throw new Error('Нет подтверждения сервера');
        if (signal.aborted) return;
        notify((result.duplicate?'Уже зарегистрировано ранее №':'Записано №')+result.id);
      } catch(e) {
        if (!signal.aborted) setRows([]);
        throw new Error((e.message || 'Нет ответа сервера')+'. Проверьте файл повторно перед следующей оплатой.');
      }
      setRows([]);
      await check(signal,source);
      await refreshData?.('accounting',{afterWrite:true});
    });
  }
  const count=group=>rows.filter(row=>groupOf(row)===group).length;
  const shown=rows.filter(row=>filter==='all'||groupOf(row)===filter);
  const report=rows.length?reconciliationSummary(rows):null;
  return <>
    {error && <p role="alert">{error}</p>}
    {packet && <>
      <header><b>Подписанные документы · {packet.documents.length}</b>
        <button type="button" disabled={!packet.documents.length} onClick={()=>download(packet)}>Выгрузить для 1С</button></header>
      {packet.documents.map(d=><article key={d.documentId}>{d.kind} №{d.number} от {d.date} · {formatRub(d.amount)}</article>)}
      {role==='бухгалтер' && packet.documents.some(d=>d.acceptsPayments) && <>
        <h3>Поступления от заказчика</h3>
        <p>Загрузите файл из 1С и сверьте поступления с выпиской. Каждая оплата записывается отдельно после подтверждения по КС-3. Совпадения по дате и сумме требуют проверки. Загрузка файла сама по себе деньги не проводит. Повторная загрузка того же файла не создаёт повторных подтверждений.</p>
        <label>Проверить файл оплат<input type="file" accept=".json,application/json" disabled={busy} onChange={preview}/></label>
        {busy && <p role="status">Обновляем данные…</p>}
        {notice && <p role="status">{notice}</p>}
        {source.length>0 && <header>
          <button type="button" disabled={busy} onClick={()=>run(signal=>{
            setRows([]);return check(signal,source);
          })}>Повторить сверку</button>
          {rows.length>0 && <button type="button" disabled={busy}
            onClick={()=>download(reconciliationFile(rows,packet),'sverka')}>Скачать сверку JSON</button>}
        </header>}
        {report && <p role="status">Сверка: новые {report.new} · уже учтены {report.skipped} · ошибки {report.errors} · подтверждено {report.confirmed}</p>}
        {rows.length>0 && <>
          <label>Показать строки<select value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="all">Все · {rows.length}</option>
            <option value="ready">К подтверждению · {count('ready')}</option>
            <option value="review">Требуют проверки · {count('review')}</option>
            <option value="posted">Уже записаны · {count('posted')}</option>
            <option value="blocked">Заблокированы · {count('blocked')}</option>
          </select></label>
          {!shown.length && <p>Нет строк с этим статусом</p>}
          {shown.map(row=><Payment key={row.externalId} row={row} busy={busy} onRecord={record}/>)}
        </>}
      </>}
    </>}
  </>;
}

function groupOf(row) {
  if (row.open) return row.review?'review':'ready';
  return row.check.state==='posted'?'posted':'blocked';
}

function Payment({row,busy,onRecord}) {
  const [verified,verify]=useState(false);
  const {check,doc}=row;
  return <article>
    <header><b>{formatRub(row.amount)} · {row.date}</b>КС-3 №{doc.number} · 1С {row.externalId}</header>
    <div>Поступило по КС-3 {formatRub(check.paid)} · Зачтено авансом {formatRub(check.credited)}</div>
    <div>К оплате по КС-3 <b>{formatRub(check.remaining)}</b></div>
    {check.state==='posted' && <b>Уже зарегистрировано ранее №{check.paymentId}</b>}
    {check.state==='reversed' && <b>Оплата №{check.paymentId} сторнирована. Повторная запись заблокирована.</b>}
    {check.state==='conflict' && <b>Номер 1С уже использован с другими данными. Сверьте выписку.</b>}
    {check.state==='excess' && <b>Сумма превышает остаток по КС-3. Запись заблокирована.</b>}
    {row.open && <>
      {check.state==='review' && <p>В журнале совпали дата и сумма. Сверьте платежи №{check.matches.join(', №')}
        {check.matchCount>check.matches.length?' и ещё '+(check.matchCount-check.matches.length):''}.</p>}
      {row.similar && <p>В файле есть другая строка с такой же датой и суммой.</p>}
      {row.exceeds && <p>Вместе новые оплаты превышают остаток по КС-3. Проверьте, какие из них проводить.</p>}
      {row.review && <div><label><input type="checkbox" disabled={busy} checked={verified}
        onChange={e=>verify(e.target.checked)}/> Сверил с выпиской, это отдельное поступление</label></div>}
      <button type="button" disabled={busy||(row.review&&!verified)}
        onClick={()=>onRecord(row,verified)}>Подтвердить оплату</button>
    </>}
  </article>;
}
