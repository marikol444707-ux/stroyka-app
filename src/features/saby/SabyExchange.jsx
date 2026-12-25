import React,{useCallback,useEffect,useRef,useState} from 'react';
import '../payments/CashDesk.css';
import './SabyExchange.css';
import Review from './Review';

const states={received:'Сохранено. Ждёт сверки. Получение не подтверждает оплату',
  draft:'Черновик создан в СБИС',
  creating:'Идёт создание. Если статус не изменится, проверьте СБИС',
  unknown:'Неизвестный статус. Сначала сверьте результат. Повторная отправка заблокирована'};
const sections={in:'Из СБИС',queue:'Очередь УПД',out:'В СБИС',log:'Журнал'};
const day=delta=>new Date(Date.now()+10800000-delta*86400000).toISOString().slice(0,10);

function Row({item,children}) {
  return <article>
    <b>{item.kind} {item.number && '№'+item.number} · {item.doc_date}</b>
    <div>{[item.party,item.amount && item.amount+' ₽'].filter(Boolean).join(' · ')}</div>
    {item.filename && <small>{item.filename}</small>}
    <div className="saby-actions">{children}</div>
  </article>;
}

async function request(path,companyId,signal,body,save=false) {
  const headers={'X-Company-Id':String(companyId),'X-Company-Mode':'company'};
  const options={cache:'no-store',signal,headers};
  if (body) {
    options.method='POST';
    if (body instanceof FormData) options.body=body;
    else {
      headers['Content-Type']='application/json';
      options.body=JSON.stringify(body);
    }
  }
  const response=await fetch(path,options);
  if (!response.ok) {
    const data=await response.json().catch(()=>({}));
    throw new Error(typeof data.detail==='string'?data.detail:'Обновите журнал и проверьте доступ к документу');
  }
  if (!save) return response.json();
  const disposition=response.headers.get('Content-Disposition') || '';
  const name=disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (!name) throw new Error('Сервер не подтвердил имя файла');
  const blob=await response.blob();
  if (signal.aborted) return;
  const link=document.createElement('a');
  link.download=decodeURIComponent(name).replace(/[/\\]/g,'_');
  link.href=URL.createObjectURL(blob);
  document.body.appendChild(link);
  try {link.click();} finally {link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),30000);}
}

export default function SabyExchange({projects=[],API,companyId}) {
  const [picked,pick]=useState('');
  const choices=projects.filter(p=>p.id>0 && !p.archived && (!p.companyId || Number(p.companyId)===companyId));
  const project=choices.find(p=>String(p.id)===picked);
  return <section className="finance-desk saby" aria-label="Обмен со СБИС">
    <h2>СБИС · Документы</h2>
    <label>Объект
      <select value={picked} onChange={e=>pick(e.target.value)}>
        <option value="">Выберите объект</option>
        {choices.map(p=><option key={p.id} value={p.id}>{p.name} · №{p.id}</option>)}
      </select>
    </label>
    {project && <Exchange key={companyId+'/'+picked} {...{API,companyId,project}}/>}
  </section>;
}

function Exchange({API,companyId,project}) {
  const path=API+'/company-documents/saby/'+companyId+'/'+project.id;
  const [tab,setTab]=useState('in');
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [query,filter]=useState(()=>({kind:'ДокОтгрВх',from:day(6),to:day(0)}));
  const [page,setPage]=useState(null);
  const [files,showFiles]=useState(null);
  const [xml,setXml]=useState(null);
  const [confirm,review]=useState(null);
  const [queue,setQueue]=useState(null);
  const [report,setReport]=useState(null);
  const current=useRef(null);
  const run=useCallback(async job=>{
    if (current.current) return;
    const controller=new AbortController();
    current.current=controller;
    const signal=controller.signal;
    setError('');setMessage('');setBusy(true);
    const api=(url='',body,download)=>request(path+url,companyId,signal,body,download);
    async function reload() {
      const result=await api();
      if (result.companyId!==companyId || Number(project.id)!==result.projectId) throw new Error('Выберите компанию заново');
      if (!signal.aborted) setData(result);
    }
    try {
      if (!job) await reload();
      else await job(api,reload,signal);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof TypeError?'Нет ответа. Обновите журнал перед повтором.':e.message);
    } finally {
      if (!signal.aborted) {current.current=null;setBusy(false);}
    }
  },[companyId,path,project.id]);
  useEffect(()=>{
    run();
    return ()=>{current.current?.abort();current.current=null;};
  },[run]);

  function pending(before=0) {
    run(async api=>{
      const next=await api('/pending?before='+before);
      setQueue(old=>before?{...next,rows:[...old.rows,...next.rows]}:next);
    });
  }
  function reconcile(id,basis='net') {
    setReport(null);
    const source=tab==='queue'?'/pending/':'/review/';
    run(async api=>setReport({id,...await api(source+id+'?basis='+basis)}));
  }
  function search(position) {
    setPage(null);showFiles(null);
    run(async api=>setPage(await api('/list',{...query,position})));
  }
  function change(key,value) {
    setPage(null);showFiles(null);filter({...query,[key]:value});
  }
  function upload(file,stamp) {
    const body=new FormData();
    body.append('file',file);
    if (stamp) body.append('confirmation',stamp);
    return body;
  }
  function preview(event) {
    const file=event.target.files?.[0];
    event.target.value='';
    setXml(null);
    if (!file) return;
    run(async api=>{
      if (file.size>2*1024*1024) throw new Error('Выберите XML до 2 МБ');
      setXml({file,row:await api('/xml',upload(file))});
    });
  }
  function commit(endpoint,body,success) {
    run(async(api,reload,signal)=>{
      try {
        const res=await api(endpoint,body);
        if (!res?.id) throw new Error('Сверьте результат в журнале');
        setMessage((res.duplicate?'Запись уже существует':success)+' · №'+res.id);
        setXml(null);showFiles(null);setReport(null);setQueue(null);setTab('log');
      } finally {
        review(null);
        if (!signal.aborted) await reload();
      }
    });
  }

  return <>
    <header>
      <span>{data && (data.configured?'Ключи СБИС настроены':'Файловый режим · API не настроен')}</span>
      {data?.configured && <button type="button" disabled={busy} onClick={()=>run(async api=>{
        const check=await api('/connection',{});
        setMessage(check.addressConfirmed?'СБИС ответил. Найден входящий документ выбранной компании.':
          'СБИС ответил. За сегодня нет документов, подтверждающих адресата. Проверьте другой период.');
      })}>Проверить связь с СБИС</button>}
      <button type="button" disabled={busy} onClick={()=>{review(null);setPage(null);showFiles(null);setXml(null);setReport(null);setTab('log');run();}}>Обновить журнал</button>
    </header>
    {error && <p role="alert">{error}</p>}
    {busy && <div role="status">Загрузка…</div>}
    {message && <div role="status">{message}</div>}
    {data && <>
      {!data.configured && <details>
        <summary>Как подключить СБИС</summary>
        <p>Проверьте ИНН и КПП выбранной компании. В СБИС откройте «Настройки → Система → Безопасность → Подключения к Saby» и зарегистрируйте приложение с доступом к ЭДО по сервисному ключу.</p>
        <p>Настройки компании №{companyId} вносит администратор на сервере. Не отправляйте ключи в чат. До подключения доступна загрузка XML.</p>
        <a href="https://saby.ru/help/integration/api/auth/add_app/" target="_blank" rel="noreferrer">Инструкция СБИС</a>
      </details>}
      {!data.hasIdentity && <p>Проверьте ИНН и КПП компании в настройках. До сверки реквизитов доступен журнал.</p>}
      <nav aria-label="Направление обмена">{Object.keys(sections).map(key=>
        <button type="button" key={key} aria-pressed={tab===key} disabled={busy}
          onClick={()=>{setTab(key);review(null);setMessage('');setError('');setReport(null);
            if(key==='queue'){setQueue(null);pending();}}}>{sections[key]}</button>)}</nav>
      {tab==='in' && data.hasIdentity && <>
        <p>Вложения сохраняются в журнале объекта «{project.name}». Загруженный документ ждёт сверки. Само получение не подтверждает оплату. Складские операции оформляются отдельно. Электронные подписи проверяйте в СБИС.</p>
        <label>Загрузить из файла · XML продавца до 2 МБ
          <input type="file" accept=".xml" onChange={preview} disabled={busy}/>
        </label>
        {xml && <Row item={xml.row}>
          <button type="button" disabled={busy} onClick={()=>commit('/xml',upload(xml.file,xml.row.stamp),'Файл сохранён')}>Сохранить на объекте</button>
          <button type="button" disabled={busy} onClick={()=>setXml(null)}>Отмена</button>
        </Row>}
        {data.configured && <>
          <h3>Входящие организации в СБИС</h3>
          <fieldset disabled={busy}>
            <label>Документы<select value={query.kind} onChange={e=>change('kind',e.target.value)}>
              <option value="ДокОтгрВх">Накладные, УПД, акты</option><option value="ДоговорДок">Договоры</option>
            </select></label>
            <label>С<input type="date" value={query.from} onChange={e=>change('from',e.target.value)}/></label>
            <label>По<input type="date" value={query.to} onChange={e=>change('to',e.target.value)}/></label>
            <button type="button" onClick={()=>search(null)}>Найти в СБИС</button>
          </fieldset>
          {page?.rows.length===0 && <p>За этот период подходящих документов нет.</p>}
          {page?.rows.map(row=><Row key={row.remoteId} item={row}>
            <button type="button" disabled={busy} onClick={()=>run(async api=>{
              const items=await api('/files',{remoteId:row.remoteId});
              showFiles({id:row.remoteId,items});
            })}>Показать вложения</button>
            {files?.id===row.remoteId && <div>
              {!files.items.length && <span>Нет поддерживаемых вложений</span>}
              {files.items.map(item=><Row item={item} key={item.stamp}>
                <button type="button" disabled={busy} onClick={()=>commit('/import',{remoteId:item.remoteId,stamp:item.stamp},'Вложение сохранено')}>Сохранить на объекте</button>
              </Row>)}
            </div>}
          </Row>)}
          {page?.position && <button type="button" disabled={busy} onClick={()=>search(page.position)}>Следующая страница</button>}
        </>}
      </>}
      {tab==='queue' && <>
        <h3>Неразобранные УПД компании</h3>
        <p>Здесь появятся XML после фоновой загрузки. Выберите объект для каждого документа. Привязка сохраняет файл и оставляет его на сверке. Приход и оплату оформляйте отдельно.</p>
        {queue?.rows.length===0 && <p>Очередь пуста. Проверьте подключение и запуск загрузки на сервере.</p>}
        {queue?.rows.map(row=><Row key={row.id} item={{...row,kind:'УПД / счёт-фактура'}}>
          <button type="button" disabled={busy} onClick={()=>report?.id===row.id?setReport(null):reconcile(row.id)}>
            {report?.id===row.id?'Закрыть сверку':'Проверить до привязки'}
          </button>
          {report?.id===row.id && <Review report={report} busy={busy} onChange={basis=>reconcile(row.id,basis)}/>}
          <button type="button" disabled={busy} onClick={()=>commit('/pending/'+row.id,{projectId:Number(project.id),stamp:row.stamp},'Файл сохранён')}>
            Привязать к «{project.name}» · №{project.id}
          </button>
        </Row>)}
        {queue?.before && <button type="button" disabled={busy} onClick={()=>pending(queue.before)}>Показать ещё</button>}
      </>}
      {tab==='out' && data.hasIdentity && <>
        <p>Подписанные договоры, КС-2 и КС-3 заказчика. {data.configured?'СБИС получит черновик. Подпишите и отправьте его отдельно в СБИС. Автоотправки нет.':'Скачайте оригинал для ручной загрузки в СБИС.'}</p>
        {data.skipped>0 && <p>Пропущено документов без подтверждённых реквизитов или версии — {data.skipped}.</p>}
        {!data.documents.length && <p>Нет доступных оригиналов.</p>}
        {data.documents.map(row=><Row key={row.documentId} item={row}>
          <button type="button" disabled={busy} onClick={()=>run(api=>api('/out/'+row.documentId+'?version='+encodeURIComponent(row.stamp),null,true))}>Скачать оригинал</button>
          {data.configured && (confirm===row.documentId ? <div>
            <p>Передать оригинал в СБИС для контрагента «{row.party}»?</p>
            <button type="button" disabled={busy} onClick={()=>commit('/draft/'+row.documentId,{stamp:row.stamp,confirm:true},'Черновик создан в СБИС')}>Подтвердить передачу</button>{' '}
            <button type="button" disabled={busy} onClick={()=>review(null)}>Отмена</button>
          </div>:<button type="button" disabled={busy} onClick={()=>review(row.documentId)}>Создать черновик</button>)}
        </Row>)}
      </>}
      {tab==='log' && <>
        <h3>Последние операции по объекту</h3>
        {!data.history.length && <p>Записей пока нет.</p>}
        {data.history.map(row=><Row key={row.id} item={row}>
          <div><b>№{row.id} · {states[row.state]}</b>
            <div>{row.actorName} · {new Date(row.createdAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</div>
            {row.remoteId && <small>СБИС · {row.remoteId}</small>}
            {row.needsReview && <div>Документ ждёт сверки. Оплата не создана и не закрыта.</div>}
            {row.needsReconcile && <div>Сначала сверьте результат. Повторная отправка или проведение без сверки недоступны.</div>}
          </div>
          {data.configured && ['unknown','creating'].includes(row.state) && <form onSubmit={event=>{
            event.preventDefault();
            const remoteId=new FormData(event.currentTarget).get('remoteId');
            commit('/check/'+row.id,{remoteId},'Оригинал сверен с СБИС');
          }}>
            <label>Идентификатор документа в СБИС<input name="remoteId" maxLength={160} required/></label>
            <button type="submit" disabled={busy}>Сверить без отправки</button>
          </form>}
          {row.direction==='in' && row.filename?.toLowerCase().endsWith('.xml') && <>
            <button type="button" disabled={busy} onClick={()=>report?.id===row.id?setReport(null):reconcile(row.id)}>
              {report?.id===row.id?'Закрыть сверку':'Сверить со сметой'}
            </button>
            {report?.id===row.id && <Review report={report} busy={busy} onChange={basis=>reconcile(row.id,basis)}/>}
          </>}
          {row.direction==='in' && <button type="button" disabled={busy} onClick={()=>run(api=>api('/in/'+row.id,null,true))}>Скачать вложение</button>}
        </Row>)}
        {data.before && <button type="button" disabled={busy} onClick={()=>run(async api=>{
          const next=await api('?before='+data.before);
          setData(old=>({...old,history:[...old.history,...next.history],before:next.before}));
        })}>Показать более ранние записи</button>}
      </>}
    </>}
  </>;
}
