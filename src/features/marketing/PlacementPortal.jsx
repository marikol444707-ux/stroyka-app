import { confirmAction } from '../../utils/actionDialogs';
import {SettlementDecision} from './Settlement';
import Reminders from './Reminders';
import {Audience,PanelPreferences} from './Audience';
import {Outcome,VisibleCard} from './Outcome';
import {CampaignSearch,Milestones} from './CampaignTools';
import {useCallback,useEffect,useRef,useState} from 'react';
import {labels,period,printDocument,rub} from './placementDocuments';
import './PlacementPortal.css';

const account='/users/marketing-advertiser';
const inbox='/system/marketing/proposals';
const sample='/users/marketing-sample';
const iso=d=>d.toISOString().slice(0,10);
const monthName=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});

function Calendar({info}){
  const [shift,setShift]=useState(0);
  const start=new Date(info.today+'T00:00:00Z');
  const first=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+shift,1));
  const day=i=>new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),i));
  const days=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  return <section aria-label="Календарь размещений" className="mp-calendar">
    <div className="mp-row">
      <button  title="Предыдущий месяц" type="button" aria-label="Предыдущий месяц" disabled={!shift} onClick={()=>setShift(shift-1)}>‹</button>
      <strong>{monthName.format(first)}</strong>
      <button  title="Следующий месяц" type="button" aria-label="Следующий месяц" disabled={iso(day(days+1))>info.until} onClick={()=>setShift(shift+1)}>›</button>
    </div>
    <div className="mp-days">
      {['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d=><small key={d}>{d}</small>)}
      {Array.from({length:days},(_,i)=>{
        const key=iso(day(i+1));
        const status=key<info.today || key>info.until?'вне периода':info.busy.includes(key)?'занято':'свободно';
        return <span key={key} aria-label={key+' · '+status} data-day={status}
          style={i?{}:{gridColumnStart:((first.getUTCDay()+6)%7)+1}}>{i+1}</span>;
      })}
    </div>
    <p>Свободные дни выделены зелёным. Зачёркнутые даты заняты. Время московское.</p>
  </section>;
}

export function Comparison({groups,title,alternative,minimum}){
  return <div className="mp-comparison">
    <strong>{alternative?'Сравнение заголовков':'Отклик на объявление'}</strong>
    <p>А · {title}{alternative && <><br/>Б · {alternative}</>}</p>
    <p>Считаем долю компаний, нажавших «Интересно» после открытия макета. Итоги после окончания срока, от {minimum} компаний на вариант.</p>
    {!groups?<p>Недостаточно данных</p>:groups.map(g=>{
      const percent=100*g.clicks/g.opened;
      return <div key={g.arm}><b>{g.arm==='A'?'А':'Б'} · {percent.toFixed(1).replace('.',',')} %</b> — {g.clicks} из {g.opened}
        <progress value={g.clicks} max={g.opened} aria-label={'Отклик '+g.arm}/></div>;
    })}
  </div>;
}

function Creative({card}){
  return <div className="mp-banner">
    {card.photo && <img src={card.photo} alt="Макет рекламодателя"/>}
    <div><small>Реклама · {card.advertiser} · Учебный макет</small>
      <strong>{card.title}</strong><p>{card.description}</p><b>{card.conditions}</b></div>
  </div>;
}

function NewRequest({send,info,run,source,copy=false}){
  const [draft,setDraft]=useState({title:'',alternative:'',description:'',conditions:'',photo:'',
    starts:info.today,ends:info.today,minimum:5,
    ...(info.options?{target:source?.target || {place:'',category:'',role:''}}:{}),...(source?{
      title:source.creative.title,alternative:source.alternative,description:source.creative.description,
      conditions:source.creative.conditions,photo:source.creative.photo,minimum:source.minimum,
      starts:copy || source.starts<info.today?info.today:source.starts,ends:copy || source.ends<info.today?info.today:source.ends,
    }:{})});
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const key=useRef(null);
  function change(name,value){
    key.current=null;
    setDraft(old=>({...old,[name]:value}));
  }
  function field(name,label,max){
    return <label>{label}<input maxLength={max} value={draft[name]} onChange={e=>change(name,e.target.value)}/></label>;
  }
  function upload(file){
    change('photo','');
    setError('');
    if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>470000){
      setError('Выберите PNG, JPEG или WebP до 470 КБ.');return;
    }
    setLoading(true);
    const reader=new FileReader();
    reader.onload=()=>change('photo',reader.result);
    reader.onerror=()=>setError('Не удалось прочитать файл.');
    reader.onloadend=()=>setLoading(false);
    reader.readAsDataURL(file);
  }
  const reserved=info.busy.some(d=>draft.starts<=d && d<=draft.ends);
  const invalid=reserved || !draft.starts || !draft.ends || draft.ends<draft.starts ||
    Date.parse(draft.ends)-Date.parse(draft.starts)>30*86400000 || draft.starts<info.today || draft.ends>info.until;
  return <details className="mp-new" open={source && !copy?true:undefined}>
    <summary>{copy?'Повторить размещение с новыми датами':source?'Исправить и подать заново':'Подать заявку на размещение'}</summary>
    {copy?<p>Выберите свободные даты. Переносятся только материалы, аудитория и настройки сравнения.</p>:source && <p>Будет создана новая заявка. Прежняя сохранится вместе с причиной возврата.</p>}
    {draft.photo && <button type="button" onClick={()=>change('photo','')}>Убрать фото</button>}
    {field('title','Заголовок А',60)}
    {field('alternative','Заголовок Б для сравнения (необязательно)',60)}
    {field('description','Описание предложения',115)}
    {field('conditions','Условия предложения',65)}
    <label>Фото до 470 КБ<input type="file" accept="image/png,image/jpeg,image/webp" disabled={loading}
      onChange={e=>upload(e.target.files?.[0])}/></label>
    {error && <p role="alert">{error}</p>}
    <div className="mp-grid">
      <label>Начало размещения<input type="date" min={info.today} max={info.until} value={draft.starts}
        onChange={e=>change('starts',e.target.value)}/></label>
      <label>Конец размещения<input type="date" min={draft.starts} max={info.until} value={draft.ends}
        onChange={e=>change('ends',e.target.value)}/></label>
      <label>Компаний на вариант, минимум<input type="number" min="5" max="1000" value={draft.minimum}
        onChange={e=>change('minimum',Number(e.target.value))}/></label>
    </div>
    {info.options && <Audience options={info.options} draft={draft} change={change} send={send} path={account}/>}
    {invalid && <p>{reserved?'В периоде есть занятые дни.':'Выберите до 31 дня по календарю.'}</p>}
    <p>Меняется только заголовок. Сравним долю компаний, нажавших «Интересно», по окончании срока. Заявка не бронирует место.</p>
    <button className="mp-main" type="button" disabled={invalid || !!error || loading || !Number.isInteger(draft.minimum)
      || draft.minimum<5 || draft.minimum>1000 || !draft.title.trim() || !draft.description.trim() || !draft.conditions.trim()}
      onClick={()=>{
        if(!key.current)key.current=window.crypto.randomUUID();
        run(account+'/'+key.current,draft,'Отправить учебные материалы владельцу на проверку?');
      }}>Отправить на проверку</button>
  </details>;
}

function Review({item,run}){
  const [price,setPrice]=useState('');
  const [reason,setReason]=useState('');
  const path=inbox+'/'+item.id;
  return <>
    {item.blocked?<p>Размещения приостановлены. Можно вернуть материалы с пояснением.</p>:<>
    <label>Цена за весь период, ₽<input inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/></label>
    <button type="button" disabled={!price} onClick={()=>run(path,{price},'Оформить учебный заказ на '+price+' ₽ и зарезервировать даты?')}>Оформить заказ</button></>}
    <label>Причина возврата<input value={reason} maxLength={180} onChange={e=>setReason(e.target.value)}/></label>
    <button type="button" disabled={!reason.trim()} onClick={()=>run(path,{reason},'Вернуть материалы рекламодателю?')}>Вернуть на доработку</button>
  </>;
}

function Order({item,run,today}){
  const row=item.order;
  const {state:s}=row;
  const decide=accept=>run(account+'/'+item.id+'/decision',{revision:row.revision,accept},accept?
    'Согласовать материалы, срок и стоимость '+rub(row.snapshot.price)+'?':'Отклонить заказ и остановить размещение?');
  return <>
    <Milestones row={row}/>
    <SettlementDecision key={row.revision} row={row} decide={(body,question)=>run(account+'/'+item.id+'/decision',body,question)}/>
    <Outcome row={row}/>
    <strong>{labels[row.status]} · {rub(row.snapshot.price)}</strong>
    <p>Поступило {rub(row.paid)} · Возвращено {rub(row.refunded)}</p>
    <div className="mp-row">
      {['Договор',...(row.priceAccepted===false?[]:['Счёт']),...(s.history.length?['Допсоглашения']:[]),...(s.closed?['Акт']:[])].map(k=>
        <button type="button" key={k} onClick={()=>printDocument(row,k)}>{k} · печать</button>)}
    </div>
    {!row.blocked && row.holdUntil && !s.closed && !['expired','cancelled'].includes(row.status) &&
      <p>Бронь до {new Date(row.holdUntil).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК. Нужна полная оплата.</p>}
    {row.refused?<p>Вы отказались от размещения.</p>:
      !s.closed && !['cancelled','expired'].includes(row.status) && row.ends>=today && <>
        {row.blocked?null:!row.current?<p>Версия изменилась. Показ остановлен.</p>:row.priceAccepted===false?
          <button type="button" onClick={()=>run(account+'/'+item.id+'/decision',
            {revision:row.revision,priceOnly:true,accept:true},'Подтвердить цену и срок? Макет согласуется отдельно.')}>Подтвердить цену и срок</button>
          :s.receipt?<>
        <p>Учебная маркировка · А {s.receipt}{s.receiptB && ' · Б '+s.receiptB}</p>
        {row.agreed?<p>Материалы и условия согласованы.</p>:
          <button type="button" className="mp-main" onClick={()=>decide(true)}>Согласовать материалы и цену</button>}
        </>:<p>Ожидается учебная маркировка.</p>}
        <button type="button" onClick={()=>decide(false)}>{row.agreed?'Отозвать согласие':'Отклонить заказ'}</button>
      </>}
  </>;
}

export function ProposalList({send,owner=false,onAccepted,onOrder}){
  const [info,setInfo]=useState(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [filter,setFilter]=useState('');
  const [offset,setOffset]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    setInfo(null);
    setError('');
    send((owner?inbox:account)+'?offset='+offset+filter).then(async response=>{
      if(!response.ok)throw new Error();
      const page=await response.json();
      if(active)setInfo(page);
    }).catch(()=>{if(active)setError('Не удалось получить заявки. Обновите список.');});
    return ()=>{active=false;};
  },[send,owner,offset,refresh,filter]);
  async function run(path,payload,message){
    if(lock.current)return;
    lock.current=true;
    if(!await confirmAction(message)){lock.current=false;return;}
    setBusy(true);
    setError('');
    setNotice('');
    try{
      const response=await send(path,{method:'PUT',body:JSON.stringify({...payload,confirmed:true})});
      const data=await response.json();
      if(!response.ok){
        setError(typeof data.detail==='string'?data.detail:'Проверьте сведения о заявке.');
        return;
      }
      if(payload.settlement && data.settlementStatus!==(payload.accept?'accepted':'returned')){
        setError('Ответ по сумме не подтверждён. Обновите заказ.');
        return;
      }
      setNotice('Сохранено в учебном кабинете.');
      setOffset(0);
      setRefresh(n=>n+1);
      if(owner && filter.startsWith('&focus='))setFilter('');
      if(owner && data.accepted)onAccepted();
    }catch{setError('Нет подтверждения. Проверьте список перед повтором.');}
    finally{setBusy(false);lock.current=false;}
  }
  return <section className="mp-portal">
    <div className="mp-row"><strong>{owner?'Заявки рекламодателей':info?.name}</strong>
      <button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Обновить заявки</button></div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!owner && !filter.startsWith('&focus=') && !info?.editorOnly && <CampaignSearch apply={(q,tab)=>{setOffset(0);setFilter('&q='+encodeURIComponent(q)+'&tab='+tab);}}/>}
    {info && <fieldset disabled={busy}>
      {info.blocked && <p role="status">Площадка приостановила размещения. Доступны история, документы, отзыв заявок и отказ от заказов в пределах ваших прав.</p>}
      {info.editorOnly && <p>Подготовка материалов. Условия, документы и решения доступны директору.</p>}
      {Array.isArray(info.alerts) && <Reminders send={send} path={owner?inbox:account} initial={info}
        open={item=>{
          if(item.order){onOrder(item.id);return;}
          setOffset(0);
          setFilter('&focus='+encodeURIComponent(item.id));
          setRefresh(n=>n+1);
        }}/>}
      {filter.startsWith('&focus=') && <button type="button" onClick={()=>setFilter('')}>Ко всем заявкам</button>}
      <div className="mp-grid">
        <Calendar info={info}/>
        {!owner && !info.blocked && <NewRequest send={send} info={info} run={run}/>}
      </div>
      {!info.items.length && <p>Заявок пока нет.</p>}
      {info.items.map(item=><article key={item.id}>
        <strong>{period(item.order || item)}</strong>
        <Creative card={item.creative}/>
        {item.audienceLabel && <p>Аудитория · {item.audienceLabel}</p>}
        <Comparison groups={item.order?.groups} title={item.creative.title} alternative={item.alternative} minimum={item.minimum}/>
        {owner?<Review item={item} run={run}/>:item.order?<Order item={item} today={info.today} run={run}/>:
          <p>{item.withdrawn?'Заявка отозвана':item.rejection?'На доработку · '+item.rejection:info.editorOnly?
            (item.accepted?'Заявка принята. Заказ доступен директору.':'Передано на рассмотрение'):'На проверке у владельца'}</p>}
        {!owner && !info.editorOnly && !item.order && !item.rejection && <button type="button"
          onClick={()=>run(account+'/'+item.id+'/decision',{withdraw:true},'Отозвать заявку?')}>Отозвать заявку</button>}
        {!owner && !info.blocked && item.order && <NewRequest send={send} info={info} run={run} source={item} copy/>}
        {item.rejection && !info.blocked && !owner && <NewRequest send={send} info={info} run={run} source={item} copy={item.withdrawn}/>}
      </article>)}
      {offset>0 && <button type="button" onClick={()=>setOffset(offset-6)}>Назад на страницу</button>}
      {info.more && <button type="button" onClick={()=>setOffset(offset+6)}>Следующая страница</button>}
    </fieldset>}
  </section>;
}

function Sample({director,send,id,requests,openKp}){
  const [chosen,setChosen]=useState('');
  const [category,setCategory]=useState('');
  const [changes,setChanges]=useState(0);
  const [note,setNote]=useState('');
  const eligible=(requests||[]).filter(r=>Number(r.companyId || r.company_id)===Number(id)
    && ['Утверждена','КП запрошены'].includes(r.status));
  const [result,setResult]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  async function act(body){
    setBusy(true);
    setError(false);
    setNote('');
    if(body.action==='open'){setChosen('');setCategory('');}
    try{
      const r=await send(sample,{method:'PUT',body:JSON.stringify(body)});
      if(!r.ok)throw new Error();
      const next=await r.json();
      if(['complaint','hide','mute'].includes(body.action) && next.applied!==body.action)throw new Error();
      if(body.action==='interest' && !next.interested)throw new Error();
      if(['disable','restore'].includes(body.action))setChanges(n=>n+1);
      setResult(next);
      setNote(({hide:'Объявление скрыто.',mute:'Партнёр отключён для компании.',complaint:'Жалоба зарегистрирована, показ приостановлен.',
        disable:'Партнёрские макеты отключены для компании.',restore:'Ограничения компании сняты.'})[body.action]||'');
    }catch{
      setError(body.action==='open'?'Макет недоступен.':'Нет подтверждения действия. Обновите кабинет и проверьте результат.');
      setResult(null);
    }
    finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!result?.available)return;
    const timer=setTimeout(()=>setResult(null),30000);
    return ()=>clearTimeout(timer);
  },[result]);
  return <section className="mp-portal">
    {error && <p role="alert">{error}</p>}
    {result?.available?<><VisibleCard send={send} ticket={result.ticket}><Creative card={result.card}/></VisibleCard><p>Учебная маркировка · {result.receipt}</p>
      {result.interested?<p role="status">Отклик учтён. Контакты не переданы.</p>:
        <button type="button" disabled={busy} onClick={()=>act({action:'interest',ticket:result.ticket})}>Интересно</button>}
      {result.supplier && openKp && <details>
        <summary>Запросить КП · {result.supplier.name}</summary>
        <p>Выберите утверждённую заявку. В снабжении проверьте позиции, получателей и данные заявки перед отправкой. Автоматической отправки нет.</p>
        <label>Заявка снабжения<select value={chosen} onChange={e=>setChosen(e.target.value)}>
          <option value="">Выберите заявку</option>
          {eligible.map(r=><option key={r.id} value={r.id}>№ {r.id} · {r.materialName}</option>)}
        </select></label>
        {!eligible.length && <p>Нет утверждённых заявок в выбранной компании.</p>}
        <button type="button" disabled={!eligible.some(r=>String(r.id)===chosen) || busy}
          onClick={()=>openKp(Number(chosen),{companyId:Number(id),supplierId:result.supplier.id,
            name:result.supplier.name,ticket:result.ticket})}>Перейти к выбору поставщиков</button>
      </details>}
      <button type="button" disabled={busy} onClick={()=>act({action:'hide',ticket:result.ticket})}>Скрыть</button>
      {director && <button type="button" disabled={busy} onClick={async ()=>(await confirmAction('Отключить этого партнёра для компании?')) &&
        act({action:'mute',ticket:result.ticket})}>Отключить партнёра</button>}
      {result.complaints && <label>Причина жалобы
        <select value={category} disabled={busy} onChange={e=>setCategory(e.target.value)}>
          <option value="">Без уточнения</option>
          {Object.entries(result.complaints).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>}
      <button type="button" disabled={busy} onClick={async ()=>(await confirmAction('Приостановить показ и направить жалобу владельцу?')) &&
        act({action:'complaint',ticket:result.ticket,...(category?{category}:{})})}>Пожаловаться</button>
      <button type="button" disabled={busy} onClick={()=>setResult(null)}>Закрыть макет</button></>:<>
      <p>Для сравнения учитывается одно открытие и один отклик от компании. Заявка не создаётся.</p>
      {note?<p role="status">{note}</p>:result && <p>Сейчас нет активного макета.</p>}
      {director && <details><summary>Настройки компании</summary>
        <PanelPreferences key={changes} send={send} path={sample}/>
        <button type="button" disabled={busy} onClick={async ()=>(await confirmAction('Отключить все сторонние макеты компании?')) &&
          act({action:'disable'})}>Отключить все</button>
        <button type="button" disabled={busy} onClick={async ()=>(await confirmAction('Снять запрет компании для всех партнёров?')) &&
          act({action:'restore'})}>Разрешить всех партнёров</button>
      </details>}
      <button type="button" disabled={busy} onClick={()=>act({action:'open'})}>Посмотреть учебный макет</button>
    </>}
  </section>;
}

function Workspace({API,id,director,panel,requests,openKp}){
  const [open,setOpen]=useState(false);
  const send=useCallback((path,options={})=>fetch(API+path,{...options,headers:{
    'X-Company-Id':String(id),'X-Company-Mode':'company','Content-Type':'application/json'
  }}),[API,id]);
  return <div className="mp-shell">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {panel?'Проверка рекламы':'Кабинет рекламодателя'} · Учебный режим {open?'−':'+'}</button>
    {open && (panel?<Sample director={director} send={send} id={id} requests={requests} openKp={openKp}/>:<ProposalList send={send}/>)}
  </div>;
}

export default function PlacementPortal({API='',companyContext,user,requests,openKp}){
  const c=companyContext?.selectedCompany;
  if(!c?.isDemo || (c.role!=='директор' && !(c.marketingSample && ['снабженец','зам_директора'].includes(c.role)) && !(c.role==='зам_директора' && c.marketingEditorOnly && !c.marketingSample)) || !c.companyId || !user?.id || user.supportDataSession ||
    (!c.marketingAdvertiser && !c.marketingSample) || companyContext.loading || companyContext.error ||
    companyContext.mode!=='company' || String(companyContext.selectedCompanyId)!==String(c.companyId))return null;
  return <Workspace director={c.role==='директор'} key={[API,user.id,c.companyId,c.role,!!c.marketingSample].join('/')} API={API} id={c.companyId} panel={c.marketingSample} requests={requests} openKp={openKp}/>;
}
