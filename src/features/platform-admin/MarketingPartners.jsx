import AdvertiserModeration from './AdvertiserModeration';
import {Outcome} from '../marketing/Outcome';
import Statement from '../marketing/Statement';
import {CampaignSearch} from '../marketing/CampaignTools';
import {useEffect,useRef,useState} from 'react';

import {rub,period,labels,printDocument} from '../marketing/placementDocuments';
import {ProposalList,Comparison} from '../marketing/PlacementPortal';
export {documentText} from '../marketing/placementDocuments';

const root='/system/marketing/partners';
const date=value=>value.split('-').reverse().join('.');

function Issue({head,locked,info,submit}){
  const [start,setStart]=useState(info.today);
  const [end,setEnd]=useState(info.today);
  const [price,setPrice]=useState('');
  const [buyer,setBuyer]=useState('');
  if(!head || locked || head.content.topic!=='partner') return <p>Для нового заказа сохраните партнёрский баннер с рекламодателем «ДемоБетон» или «ДемоСнаб».</p>;
  const match=buyer && info.partners[buyer]===head.content.advertiser;
  return <div className="mk-actions">
    <label>Рекламодатель и плательщик<select value={buyer} onChange={e=>setBuyer(e.target.value)}>
      <option value="">Выберите из реестра</option>
      {Object.entries(info.partners).map(([key,name])=><option value={key} key={key}>{name}</option>)}
    </select></label>
    <label>Первый день<input type="date" min={info.today} value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>Последний день размещения<input type="date" min={start} value={end} onChange={e=>setEnd(e.target.value)}/></label>
    <label>Стоимость, ₽<input inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/></label>
    <button type="button" className="mk-save" disabled={!match || !price || !start || !end || end<start}
      onClick={()=>submit('issue',{draftId:head.id,version:head.version,partner:buyer,starts:start,ends:end,price},
        'Оформить учебный договор и счёт на '+price+' ₽ для '+info.partners[buyer]+'?')}>Оформить договор и счёт</button>
    {buyer && !match && <p role="alert">Рекламодатель должен совпадать с указанным в баннере.</p>}
  </div>;
}

function Operations({row,submit,today,blocked}){
  const [ref,setRef]=useState('');
  const [amount,setAmount]=useState('');
  const [start,setStart]=useState(today);
  const [rights,setRights]=useState('');
  const [issue,setIssue]=useState(0);
  const [decision,setDecision]=useState('');
  const [manual,setAgreed]=useState(false);
  const agreed=row.state.portal?!!row.state.portal.agreed:manual;
  const [labelled,setLabelled]=useState(false);
  const [settlement,setSettlement]=useState('');
  const [provided,setProvided]=useState('');
  const [ai,setAi]=useState('');
  const [fees,setFees]=useState('');
  const {state:s,snapshot:d}=row;
  const action=(name,title,payload={},disabled=false,question=title+'?')=>
    <button type="button" disabled={disabled} onClick={()=>submit(name,payload,question,row)}>{title}</button>;
  const bank={reference:ref,amount};
  const expired=row.status==='expired';
  return <>
    {blocked && <p>Размещения приостановлены площадкой. Можно сверить расчёты, отменить заказ или оформить возврат.</p>}
    {!blocked && s.portal?.priceAccepted===false && <p>Цена ещё не подтверждена рекламодателем.</p>}
    {s.holdUntil && row.status!=='expired' && !s.cancelled && <p>Бронь до {new Date(s.holdUntil).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>}
    {!blocked && !s.cancelled && row.status!=='expired' && <Statement row={row} submit={submit}/>}
    {s.review && <div className="mk-actions">
      <label>Открытый вопрос<select value={issue} onChange={e=>{setIssue(Number(e.target.value));setDecision('');}}>
        {(s.reviews || [s.review]).map((question,i)=><option key={i} value={i}>{i+1}. {question}</option>)}
      </select></label>
      <label>Решение<input value={decision} maxLength={240} onChange={e=>setDecision(e.target.value)}/></label>
      {action('resolve','Завершить проверку',{issue,decision},decision.trim().length<4,
        'Закрыть выбранный вопрос? Остальные проверки сохранятся.')}
    </div>}
    <details>
      <summary>Поступления и возвраты</summary>
      {Object.entries(s.payments).map(([k,v])=><p key={k}>{k} · {rub(v.amount)} · {v.reversed?'Отменено':date(v.date)}</p>)}
      {Object.entries(s.refunds).map(([k,v])=><p key={k}>{k} · Возврат {rub(v)}</p>)}
      <div className="mk-actions">
        <label>Номер операции<input maxLength={50} value={ref} onChange={e=>setRef(e.target.value)} placeholder="BANK-001"/></label>
        <label>Сумма, ₽<input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        {!blocked && !s.cancelled && action('payment','Учесть поступление',{...bank,payer:d.partner},!ref || !amount || s.portal?.priceAccepted===false || row.status==='expired',
          'Подтвердить учебное поступление '+amount+' ₽ от '+d.buyer.name+'?')}
        {action('reverse','Отменить поступление',{reference:ref},!ref,'Отменить учебное поступление '+ref+'?')}
        {action('refund','Подтвердить возврат',bank,!ref || !amount || !row.balance,
          'Отдельно подтвердить учебный возврат '+amount+' ₽ и остановку размещения?')}
      </div>
      <p>Для возврата нужен новый номер. Для отмены укажите номер исходного поступления.</p>
    </details>
    {expired && !s.cancelled && <>
      <p>Даты освобождены. Сверьте аванс и отмените заказ. Для нового размещения потребуется новая заявка.</p>
      {action('cancel','Отменить заказ',{},false,'Отменить заказ? Возврат оформляется отдельно.')}
    </>}
    {!s.cancelled && !expired && blocked &&
      action('cancel','Отменить заказ',{},false,'Отменить заказ? Возврат оформляется отдельно.')}
    {!s.cancelled && !expired && !blocked && <>
      <details>
        <summary>Маркировка и согласование</summary>
        {s.receiptB && <p>Заголовок Б · {s.portal.alternative} · {s.receiptB}</p>}
        <p>Реклама · {d.buyer.name} · {s.receipt || 'Идентификатор не получен'}</p>
        <div className="mk-actions">
          {action('register','Сымитировать регистрацию',{accepted:true},!row.current)}
          {action('register','Сымитировать отказ ОРД',{accepted:false},!row.current)}
        </div>
        {s.receipt && <>
          <label>Права действуют до<input type="date" min={row.ends} value={rights} onChange={e=>setRights(e.target.value)}/></label>
          {s.portal?<p>{agreed?'Рекламодатель согласовал материалы в кабинете.':s.portal.refused?'Рекламодатель отказался.':'Ожидается решение рекламодателя в кабинете.'}</p>:
          <label className="mk-check"><input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>Партнёр согласовал версию {row.version}, срок и условия</label>}
          <label className="mk-check"><input type="checkbox" checked={labelled} onChange={e=>setLabelled(e.target.checked)}/>Проверил права, площадку, пометку «Реклама» и идентификатор</label>
          {action('approve','Утвердить размещение',{rightsUntil:rights,partnerAgreed:agreed,labelled,receipt:s.receipt},
            !agreed || !labelled || rights<row.ends || !row.current || !!s.review)}
        </>}
      </details>
      <div className="mk-actions">
        {s.active?action('pause','Приостановить'):action('launch','Запустить учебный показ',{},row.status!=='ready',
          'Проверить запуск без публикации у клиентов?')}
        {action('complaint','Зарегистрировать жалобу')}
        {action('cancel','Отменить заказ',{},false,'Отменить заказ? Возврат оформляется отдельно.')}
      </div>
      {(!s.started || today<row.starts) && <div className="mk-actions">
        <label>Новое начало<input type="date" min={today} value={start} onChange={e=>setStart(e.target.value)}/></label>
        {action('shift','Перенести весь срок',{starts:start},!start || start===row.starts,
          'Перенести размещение? Потребуются новая маркировка и согласование. До полной оплаты рекламодателю нужно повторно подтвердить даты.')}
      </div>}
    </>}
    {(s.cancelled || row.ends<today) && <details>
      <summary>Сверка и закрытие</summary>
      <p>Укажите учебные расходы отдельно. Если расходов нет, введите ноль.</p>
      <div className="mk-actions">
        <label>Оказано, ₽<input inputMode="decimal" value={provided} onChange={e=>setProvided(e.target.value)}/></label>
        <label>Расходы на ИИ, ₽<input inputMode="decimal" value={ai} onChange={e=>setAi(e.target.value)}/></label>
        <label>Обязательные платежи, ₽<input inputMode="decimal" value={fees} onChange={e=>setFees(e.target.value)}/></label>
        <label>Основание суммы при неполном сроке (видно партнёру)<input maxLength={320}
          value={settlement} onChange={e=>setSettlement(e.target.value)}/></label>
        {action('close','Закрыть период и оформить акт',{provided,aiCost:ai,fees,settlement},!provided || !ai || !fees || !!s.review)}
      </div>
    </details>}
  </>;
}

function Trial({row,submit,today,blocked}){
  const {snapshot:d,state:s}=row;
  const metrics=[['Заказано',d.price],['Выставлено',d.price],['Поступило',row.paid],['Возвращено',row.refunded],
    ['После возвратов',row.balance],['Оказано',s.closed?.provided],['ИИ',s.closed?.aiCost],['Обязательные платежи',s.closed?.fees]];
  return <article>
    <div className="mk-row"><strong>{d.buyer.name} · {d.title} · v{row.version}</strong><b>{labels[row.status]}</b></div>
    <p>{period(row)} · {d.placement}</p>
    {d.audienceLabel && <p>Аудитория · {d.audienceLabel}</p>}
    {row.seconds!=null && <p>Учебное размещение было включено в пределах срока {(row.seconds/3600).toFixed(2)} ч.</p>}
    {s.resolutions?.length>0 && <details><summary>Решения по замечаниям</summary>
      {s.resolutions.map((r,i)=><p key={i}>{r.reason} · {r.decision}</p>)}</details>}
    {s.registrations?.length>0 && <details><summary>Квитанции учебного ОРД</summary>
      {s.registrations.map((r,i)=><p key={i}>{period(r)} · v{r.version} · {r.first || 'Отказ'} {r.second}</p>)}</details>}
    <Outcome row={row} owner/>
    {s.portal && <Comparison groups={row.groups} minimum={s.portal.minimum} title={d.title} alternative={s.portal.alternative}/>}
    <dl>{metrics.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{rub(value)}</dd></div>)}</dl>
    <div className="mk-actions">{['Договор',...(s.portal?.priceAccepted===false?[]:['Счёт']),...(s.history.length?['Допсоглашения']:[]),...(s.closed?['Акт']:[])].map(kind=>
      <button type="button" key={kind} onClick={()=>printDocument(row,kind)}>{kind} · печать</button>)}</div>
    {!s.closed && <>
      {!!row.blockers.length && <p>{row.blockers.join(' · ')}</p>}
      <Operations blocked={blocked} key={row.revision} row={row} submit={submit} today={today}/>
    </>}
  </article>;
}

export default function MarketingPartners({sendJson,head,locked}){
  const [info,setInfo]=useState(null);
  const [month,setMonth]=useState('');
  const [filter,setFilter]=useState('');
  const [offset,setOffset]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const seq=useRef(0);
  useEffect(()=>{
    const n=seq.current+1;
    seq.current=n;
    setInfo(null);
    setError('');
    sendJson(root+'?offset='+offset+filter+(month?'&month='+encodeURIComponent(month):'')).then(async r=>{
      if(!r.ok) throw new Error();
      const data=await r.json();
      if(n===seq.current) setInfo(data);
    }).catch(()=>{if(n===seq.current)setError('Заказы недоступны. Обновите список.');});
    return ()=>{seq.current=n+1;};
  },[sendJson,head,offset,refresh,filter,month]);

  async function moderate(item,reason){
    const blocked=!item.blocked;
    const question=blocked?'Приостановить все размещения '+item.name+' и сбросить согласования показов?':
      'Снять блокировку '+item.name+'? Для запуска потребуется отдельное согласование.';
    if(pending.current || !window.confirm(question))return;
    const n=seq.current;
    pending.current=true;
    setBusy(true);
    setNotice('');
    setError('');
    try{
      const body={blocked,reason,partner:item.partner,revision:item.revision,confirmed:true};
      const r=await sendJson('/system/marketing/moderation/'+item.id,{method:'PUT',body:JSON.stringify(body)});
      const data=await r.json();
      if(n!==seq.current)return;
      if(!r.ok || data.blocked!==blocked || data.revision!==item.revision+1){
        setError(typeof data.detail==='string'?data.detail:'Решение не подтверждено. Обновите заказы.');
        return;
      }
      setNotice(item.name+' · '+(blocked?'Размещения приостановлены. Остановлено показов и плановых запусков · '+data.stopped:
        'Блокировка снята. Показы автоматически не запускаются.'));
      setRefresh(v=>v+1);
    }catch{
      if(n===seq.current)setError('Нет подтверждения решения. Обновите заказы перед повтором.');
    }finally{pending.current=false;setBusy(false);}
  }

  async function submit(action,data,question,row){
    if(pending.current || !window.confirm(question)) return;
    const n=seq.current;
    pending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    try{
      const id=row?.id || window.crypto.randomUUID();
      const body={action,revision:row?.revision || 0,operation:window.crypto.randomUUID(),confirmed:true,...data};
      const r=await sendJson(root+'/'+id,{method:'PUT',body:JSON.stringify(body)});
      const next=await r.json();
      if(n!==seq.current) return;
      if(!r.ok){
        setError(typeof next.detail==='string'?next.detail:'Обновите список и проверьте данные.');
        return;
      }
      if(!row)setOffset(0);
      setRefresh(v=>v+1);
      setNotice('Учебная операция сохранена. '+labels[next.status]+'.');
    }catch{
      if(n===seq.current)setError('Ответ не получен. Сверьте список перед повтором.');
    }finally{pending.current=false;setBusy(false);}
  }

  return <section className="mk-card mk-results mk-partners" aria-label="Партнёрские размещения">
    <div className="mk-row"><h3>Партнёрские размещения</h3>
      <button type="button" disabled={busy} onClick={()=>setRefresh(v=>v+1)}>Обновить заказы</button>
    </div>
    <p>Учебный режим. Только вымышленные данные. Без переводов денег, передачи в ОРД и публикации у клиентов.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {info?.summary && <details open>
      <summary>Сводка по всем заказам кабинета</summary>
      <p>На проверке · {info.summary.reviews} · ожидают закрытия после окончания · {info.summary.ended} · временных броней · {info.summary.held}</p>
      <label>Месяц закрытия актов<input type="month" value={info.summary.month} onChange={e=>setMonth(e.target.value)}/></label>
      <dl>{[['Акты',info.summary.documents],['Оказано',rub(info.summary.provided)],['ИИ',rub(info.summary.ai)],
        ['Обязательные платежи',rub(info.summary.fees)],['После этих затрат',rub(info.summary.provided-info.summary.ai-info.summary.fees)]]
        .map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    </details>}
    {filter.startsWith('&focus=')?<button type="button" onClick={()=>setFilter('')}>Ко всем заказам</button>:
    <CampaignSearch owner apply={(q,tab)=>{setOffset(0);setFilter('&q='+encodeURIComponent(q)+'&attention='+(tab==='attention'));}}/>}
    {info && <fieldset disabled={busy}>
      <AdvertiserModeration items={info.moderation} apply={moderate}/>
      {info.portalEnabled && <ProposalList owner send={sendJson}
        onOrder={id=>{setOffset(0);setFilter('&focus='+encodeURIComponent(id));setRefresh(v=>v+1);}}
        onAccepted={()=>{setOffset(0);setFilter('');setRefresh(v=>v+1);}}/>}
      <Issue head={head} info={info} locked={locked} submit={submit}/>
      {info.items.map(row=><Trial key={row.id} row={row} today={info.today} submit={submit}
        blocked={!!info.moderation?.some(m=>m.id===row.state.portal?.company && m.blocked)}/>)}
      <div className="mk-actions">
        {offset>0 && <button type="button" onClick={()=>setOffset(offset-25)}>Предыдущие заказы</button>}
        {info.more && <button type="button" onClick={()=>setOffset(offset+25)}>Следующие заказы</button>}
      </div>
    </fieldset>}
  </section>;
}
