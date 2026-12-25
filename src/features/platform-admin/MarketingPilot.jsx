import { confirmAction } from '../../utils/actionDialogs';
import {useEffect, useRef, useState} from 'react';

import MarketingResults from './MarketingResults';

const root='/system/marketing/pilot';
const human=date=>date.split('-').reverse().join('.');
const intervals={1:'Раз в день',3:'Раз в три дня',7:'Раз в неделю'};
const audience={director:'Директор',leadership:'Директор и заместитель'};

export default function MarketingPilot({sendJson, head, locked}) {
  const [info,setInfo]=useState(null);
  const [company,setCompany]=useState('');
  const [group,setGroup]=useState('director');
  const [starts,setStarts]=useState('');
  const [ends,setEnds]=useState('');
  const [frequency,setFrequency]=useState(1);
  const [approved,setApproved]=useState(false);
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const pending=useRef(false);
  const topic=head?.content?.topic;
  const excluded=['partner','extra_users','extra_projects'].includes(topic);
  const jev=topic==='jev_procurement';
  const target=info?.companies.find(item=>String(item.id)===company);
  const recipient=jev?'director':group;
  // Date-only ISO values are parsed at UTC midnight. Both endpoints count.
  const days=(Date.parse(ends)-Date.parse(starts))/86400000+1;
  const periodError=!starts || !ends ? 'Укажите обе даты.'
    : starts<info?.today ? 'Начало не может быть раньше сегодняшнего дня.'
    : days<1 ? 'Последний день не может быть раньше начала.'
    : !Number.isInteger(days) || ends>='9999-01-01' ? 'Проверьте даты показа.'
    : days>31
      ? 'Выберите период до 31 дня включительно.' : '';
  const canApprove=Boolean(target && !periodError && head && !locked && !excluded);

  useEffect(()=>{
    let active=true;
    setInfo(null);
    setApproved(false);
    sendJson(root).then(async response=>{
      if (!response.ok) throw new Error();
      const data=await response.json();
      if (!active) return;
      setInfo(data);
      setCompany('');
      setStarts(data.today);
      setEnds(data.today);
    }).catch(()=>{if(active)setError('Не удалось проверить список показов. Обновите его.');});
    return ()=>{active=false;};
  },[sendJson,refresh]);
  useEffect(()=>{setApproved(false);},[locked,head]);

  async function run(path,body,success) {
    if (pending.current) return;
    pending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response=await sendJson(root+path,{method:'POST',body:JSON.stringify(body)});
      const result=await response.json();
      if (!response.ok) throw new Error(typeof result?.detail==='string'?result.detail:'Проверьте доступ к пилоту.');
      setNotice(success);
      setRefresh(n=>n+1);
    } catch (e) {
      setError(e instanceof TypeError?'Нет подтверждения. Обновите список.':e.message);
    } finally {pending.current=false;setBusy(false);}
  }
  function launch() {
    if (!canApprove || !approved) return;
    setApproved(false);
    run('/launch/'+head.id,{version:head.version,companyId:Number(target.id),audience:recipient,
      interval:frequency,starts,ends,confirmed:true,run:info.run},'Тестовый показ назначен.');
  }
  return <section className="mk-card mk-pilot" aria-label="Тестовые показы">
    <div className="mk-row">
      <h3>Тестовые показы</h3>
      <div className="mk-actions">
        <button type="button" disabled={busy} onClick={()=>{setError('');setRefresh(n=>n+1);}}>Обновить показы</button>
        <button type="button" className="mk-stop" disabled={busy} onClick={async ()=>{
          if ((await confirmAction('Остановить все тестовые показы платформы, включая запланированные?')))
            run('/stop',{stopAll:true},'Все тестовые показы остановлены.');
        }}>Остановить все показы</button>
      </div>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {info && <>
      {!head || locked ? <p>Откройте или сохраните последнюю версию баннера, чтобы назначить показ.</p>
        : excluded ? <p>Для партнёрских объявлений и заказа дополнительных мест пилот недоступен.</p>
        : !info.companies.length ? <p>Нет разрешённых учебных компаний.</p>
        : <fieldset disabled={busy} onChange={()=>setApproved(false)}>
          <legend>{head.content.name} · версия {head.version}</legend>
          <div className="mk-actions">
            <label>Учебная компания<select value={company} onChange={e=>setCompany(e.target.value)}>
              <option value="">Выберите компанию</option>
              {info.companies.map(c=><option key={c.id} value={c.id}>{c.name} · №{c.id}</option>)}
            </select></label>
            <label>Аудитория<select disabled={jev} value={recipient} onChange={e=>setGroup(e.target.value)}>
              {Object.entries(audience).map(([key,value])=><option key={key} value={key}>{value}</option>)}
            </select></label>
            <label>Частота<select value={frequency} onChange={e=>setFrequency(Number(e.target.value))}>
              {Object.entries(intervals).map(([key,value])=><option key={key} value={key}>{value}</option>)}
            </select></label>
          </div>
          <div className="mk-actions">
            <label>Начало<input type="date" min={info.today} value={starts} onChange={e=>setStarts(e.target.value)}/></label>
            <label>Последний день<input type="date" min={starts} value={ends} onChange={e=>setEnds(e.target.value)}/></label>
          </div>
          <small>Период показа — до 31 дня включительно.</small>
          {periodError && <p role="alert">{periodError}</p>}
          {canApprove && <section aria-label="Условия пробного показа" className="mk-plan">
            <strong>{target.name} · №{target.id}</strong>
            <p>{audience[recipient]} · {intervals[frequency]}</p>
            <p>{human(starts)} — {human(ends)} по Москве. Один баннер на главной в день.</p>
            <p>Стоимость показа — 0 ₽. Публичная карточка не изменится. Кнопка откроет условия без заказа и оплаты.</p>
          </section>}
          <label className="mk-check"><input type="checkbox" disabled={!canApprove} checked={approved}
            onChange={e=>{e.stopPropagation();setApproved(e.target.checked);}}/>
            Проверил текст, права на материалы и аудиторию. Разрешаю учебный показ собственного предложения.
          </label>
          <button type="button" className="mk-save" onClick={launch}
            disabled={!canApprove || !approved}>Назначить показ</button>
        </fieldset>}
      {info.items.length>0 && <h3>Мои назначения</h3>}
      {info.items.map(item=>{
        const target=info.companies.find(c=>c.id===item.companyId);
        const status=item.outdated?'Остановлено после правки':!target?'Компания недоступна':
          item.starts>info.today?'Запланировано':'Период начался';
        return <div key={item.id} className="mk-row mk-plan">
          <div><strong>{item.name} · v{item.version}</strong>
            <p>{target?.name || 'Учебная компания'} №{item.companyId} · {audience[item.audience]} · {intervals[item.interval]}</p>
            <small>{human(item.starts)} — {human(item.ends)} · {status}</small></div>
          <button type="button" disabled={busy} onClick={()=>run('/stop',{id:item.id},'Назначение снято.')}>Снять показ</button>
        </div>;
      })}
      {info.resultsEnabled && <MarketingResults sendJson={sendJson} today={info.today}/>}
    </>}
  </section>;
}
