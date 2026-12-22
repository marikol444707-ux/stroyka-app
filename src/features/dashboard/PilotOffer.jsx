import {useEffect, useRef, useState} from 'react';
import './PilotOffer.css';

export default function PilotOffer({API='',companyContext,user}) {
  const company=companyContext?.selectedCompany;
  const id=company?.companyId;
  if (!company?.marketingPilot || !company.isDemo || !user?.id || user.supportDataSession
      || !id || companyContext.mode!=='company' || companyContext.loading || companyContext.error
      || String(id)!==String(companyContext.selectedCompanyId)
      || !['директор','зам_директора'].includes(company.role)) return null;
  return <Placement key={[API,user.id,id,company.role].join('/')} API={API} companyId={id}/>;
}

function Placement({API,companyId}) {
  const [card,setCard]=useState(null);
  const [details,setDetails]=useState(null);
  const [accepted,setAccepted]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const element=useRef(null);
  const send=useRef(null);
  const dismissed=useRef(false);
  useEffect(()=>{
    let active=true;
    let expiry, poll;
    const ctrl=new AbortController();
    const ticket=window.crypto.randomUUID();
    const headers={'Content-Type':'application/json','X-Company-Mode':'company','X-Company-Id':String(companyId)};
    const url=API+'/users/marketing-pilot/'+ticket;
    function close() {
      if(!active) return;
      active=false;
      clearTimeout(expiry);
      clearInterval(poll);
      setCard(null);
      setDetails(null);
    }
    let pending=false;
    async function request(action,notice) {
      if (!active) return;
      const interactive=['confirm','details','complaint'].includes(action);
      if(interactive) {
        if(pending) return;
        pending=true;
        setBusy(true);
        setError('');
      }
      if (action==='hide') {
        dismissed.current=true;
        close();
      }
      const body=action==='confirm'?{action,accepted:true,notice}:{action};
      const attempt=new AbortController();
      const abort=()=>attempt.abort();
      ctrl.signal.addEventListener('abort',abort);
      const timeout=setTimeout(abort,8000);
      try {
        const response=await fetch(url,{method:'PUT',headers,body:JSON.stringify(body),
          ...(action==='hide'?{keepalive:true}:{signal:attempt.signal})});
        if(!active) return;
        if(!response.ok) return close();
        const data=await response.json();
        if(!active) return;
        if (!data?.available || !(data.expiresIn>0)) return close();
        if (action==='offer') {
          setCard(data.card);
          expiry=setTimeout(close,data.expiresIn*1000);
          poll=setInterval(()=>request('check'),15000);
        }
        if (action==='details') setDetails(data);
        if (action==='confirm') {
          if(!data.submitted) return close();
          setDetails(previous=>({...previous,submitted:true}));
          setAccepted(false);
        }
      } catch {
        if(active && action==='confirm') setError('Нет ответа. Повторите подтверждение. Дубля не будет.');
        else close();
      } finally {
        ctrl.signal.removeEventListener('abort',abort);
        clearTimeout(timeout);
        if(interactive && active){pending=false;setBusy(false);}
      }
    }
    send.current=request;
    // Avoid reserving a daily slot for a pre-render or a StrictMode probe.
    let requested=false;
    const begin=()=>{
      if(!active || dismissed.current || document.hidden) return;
      if(!requested){requested=true;request('offer');}
      else request('check');
    };
    const start=setTimeout(begin,0);
    document.addEventListener('visibilitychange',begin);
    return ()=>{
      active=false;
      ctrl.abort();
      clearTimeout(start);
      clearTimeout(expiry);
      clearInterval(poll);
      document.removeEventListener('visibilitychange',begin);
    };
  },[API,companyId]);

  useEffect(()=>{
    if(!card || !element.current || !window.IntersectionObserver) return;
    let half=false, counted=false, timer;
    function update(){
      clearTimeout(timer);
      if(half && !document.hidden && !counted) timer=setTimeout(()=>{
        if(!document.hidden && half && !counted){counted=true;send.current('visible');}
      },1000);
    }
    const observer=new IntersectionObserver(entries=>{
      half=entries[entries.length-1].intersectionRatio>=0.5;
      update();
    },{threshold:[0.5]});
    observer.observe(element.current);
    document.addEventListener('visibilitychange',update);
    return ()=>{clearTimeout(timer);observer.disconnect();document.removeEventListener('visibilitychange',update);};
  },[card]);

  if (!card) return null;
  function decline(){
    setAccepted(false);
    setError('');
    setDetails(null);
  }
  return <aside ref={element} className={'pilot-offer pilot-'+card.theme} aria-label="Учебное предложение">
    {card.photo && <img src={card.photo} className="pilot-background" alt=""/>}
    <button  title="Скрыть предложение" type="button" className="pilot-dismiss" aria-label="Скрыть предложение" disabled={busy}
      onClick={()=>send.current('hide')}>×</button>
    {card.logo && <img src={card.logo} alt="Логотип" className="pilot-logo"/>}
    <div className="pilot-copy">
      <small>Реклама · Стройка · Учебный показ</small>
      <strong>{card.title}</strong><p>{card.description}</p><b>{card.conditions}</b>
      {details && <p role="status">Учебные условия · {details.details}. Показ до {details.ends.split('-').reverse().join('.')}. {details.notice?'Без подключения услуги и списаний.':'Заявка не отправлена, услуга не подключена.'}</p>}
    </div>
    <button type="button" className="pilot-action" aria-expanded={!!details}
      disabled={busy} onClick={()=>details?decline():send.current('details')}>{details?'Свернуть':card.button}</button>
    {details?.notice && <div className="pilot-intent">
      {details.submitted ? <p role="status">Учебная заявка компании уже принята.</p> : <>
        <p>Владелец платформы «Стройка» получит название компании «{details.company}» и название предложения «{card.title}», чтобы рассмотреть интерес к услуге. Контакты не передаются.</p>
        <label><input type="checkbox" checked={accepted} disabled={busy}
          onChange={e=>setAccepted(e.target.checked)}/>Разрешаю передать эти данные для учебной заявки</label>
        {error && <p role="alert">{error}</p>}
        <button type="button" className="pilot-action" disabled={!accepted || busy}
          onClick={()=>send.current('confirm',details.notice)}>Подтвердить заявку</button>
        <button type="button" disabled={busy} onClick={decline}>Отказаться</button>
      </>}
      <button type="button" disabled={busy} onClick={()=>send.current('complaint')}>Пожаловаться и скрыть</button>
    </div>}
  </aside>;
}
