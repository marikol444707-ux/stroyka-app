import {useEffect, useRef, useState} from 'react';

const root='/system/marketing/pilot';
const metrics=[
  ['issued','Выдачи'],['views','Видимые показы'],['viewers','Уникальные зрители'],
  ['clicks','Переходы'],['leads','Заявки'],['ctr','CTR',' %'],['conversion','Конверсия',' %'],
  ['hidden','Скрытия'],['complaints','Жалобы'],['unverified','Открытия без видимого показа'],
  ['costPerLead','Цена заявки',' ₽'],['payments','Оплаченные подключения'],['revenue','Поступления',' ₽'],
];

function Totals({title,row}) {
  return <article>
    <h4>{title}</h4>
    {row?<dl>{metrics.map(([key,name,unit=''])=><div key={key}>
      <dt>{name}</dt><dd>{row[key]==null?'—':String(row[key]).replace('.',',')+unit}</dd>
    </div>)}</dl>:<p>Недостаточно данных для отчёта.</p>}
  </article>;
}

function Inbox({sendJson,refresh}) {
  const [list,setList]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [version,setVersion]=useState(0);
  const pending=useRef(false);
  useEffect(()=>{
    let active=true;
    setList(null);
    setError('');
    sendJson(root+'/requests').then(async r=>{
      if(!r.ok) throw new Error();
      const data=await r.json();
      if(active) setList(data);
    }).catch(()=>{if(active) setError('Не удалось получить заявки.');});
    return ()=>{active=false;};
  },[sendJson,refresh,version]);

  async function handle(id){
    if(pending.current) return;
    pending.current=true;
    setBusy(true);
    try{
      const r=await sendJson(root+'/requests/'+id+'/handled',{method:'PUT'});
      if(!r.ok) throw new Error();
      setVersion(v=>v+1);
    }catch{setError('Не удалось подтвердить обработку. Обновите данные.');}
    finally{pending.current=false;setBusy(false);}
  }
  return <>
    <h4>Новые учебные заявки за весь пилот</h4>
    {error && <p role="alert">{error}</p>}
    {!list && !error && <p>Загрузка заявок…</p>}
    {list?.items.length===0 && <p>Новых заявок нет.</p>}
    {list?.items.map(item=><div className="mk-row mk-plan" key={item.id}>
      <div><strong>{item.company}</strong><p>{item.title}</p></div>
      <button type="button" disabled={busy} onClick={()=>handle(item.id)}>Отметить обработанной</button>
    </div>)}
    {list?.more && <p>Показаны первые 50 заявок. После обработки появятся следующие.</p>}
  </>;
}

export default function MarketingResults({sendJson,today}) {
  const [month,setMonth]=useState(today.slice(0,7));
  const [report,setReport]=useState(null);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const path=root+'/report?month='+encodeURIComponent(month);
  useEffect(()=>{
    let active=true;
    setReport(null);
    setError('');
    if(!month) return;
    sendJson(path).then(async r=>{
      if(!r.ok) throw new Error();
      const data=await r.json();
      if(active && data.month===month) setReport(data);
    }).catch(()=>{if(active)setError('Отчёт недоступен. Обновите данные.');});
    return ()=>{active=false;};
  },[sendJson,month,path,refresh]);

  async function download(){
    setBusy(true);
    setError('');
    try {
      const r=await sendJson(path+'&download=true');
      if(!r.ok || !r.headers.get('content-type')?.startsWith('text/csv')) throw new Error();
      const url=URL.createObjectURL(await r.blob());
      const link=document.createElement('a');
      link.download='marketing-'+month+'.csv';
      link.href=url;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {setError('Не удалось скачать CSV.');}
    finally {setBusy(false);}
  }

  return <section className="mk-results" aria-label="Заявки и результаты">
    <div className="mk-row">
      <h3>Заявки и результаты</h3>
      <button type="button" onClick={()=>setRefresh(v=>v+1)}>Обновить данные</button>
    </div>
    <Inbox sendJson={sendJson} refresh={refresh}/>
    <div className="mk-actions">
      <label>Месяц показа<input type="month" value={month} disabled={busy}
        onChange={e=>setMonth(e.target.value)}/></label>
      <button type="button" disabled={!month || report?.month!==month || busy} onClick={download}>Скачать CSV</button>
    </div>
    <p>В отчёте только итоги по вашим предложениям. Для каждой группы нужно минимум пять зрителей из пяти компаний.</p>
    {error && <p role="alert">{error}</p>}
    {!month && <p>Выберите месяц.</p>}
    {month && !report && !error && <p>Загрузка отчёта…</p>}
    {report?.month===month && <>
      <Totals title="Клиенты" row={report.live}/>
      <Totals title="Учебные данные" row={report.pilot}/>
      <p>CTR показывает долю переходов от видимых показов. Конверсия показывает долю заявок от переходов. Открытия без видимого показа учитываются отдельно.</p>
      <p>В пилоте нет оплаты услуг и согласованной стоимости размещения. Прочерк означает, что показатель нельзя рассчитать.</p>
    </>}
  </section>;
}
