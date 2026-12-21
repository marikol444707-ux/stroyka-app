import {useEffect,useState} from 'react';

// Refresh only the reminders. Never replace a form while someone is editing it.
export default function Reminders({send,path,initial,open}){
  const [data,setData]=useState(initial);
  const [stale,setStale]=useState(false);
  useEffect(()=>{
    let active=true;
    let pending=false;
    async function refresh(){
      if(document.hidden || pending)return;
      pending=true;
      try{
        const response=await send(path+'?alerts=true');
        if(!response.ok){
          if(active && [401,403,404].includes(response.status))setData({alerts:[]});
          throw new Error();
        }
        const next=await response.json();
        if(!Array.isArray(next.alerts))throw new Error();
        if(active){setData(next);setStale(false);}
      }catch{if(active)setStale(true);}
      finally{pending=false;}
    }
    const timer=setInterval(refresh,60000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      active=false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[send,path]);
  return <aside aria-live="polite" className="mp-reminders">
    {stale && <p>Напоминания не обновились. Проверьте список вручную.</p>}
    {!!data.alerts.length && <details open>
      <summary>Требуют внимания · {data.alerts.length}{data.moreAlerts?'+':''}</summary>
      {data.alerts.map(item=><div key={item.id} className="mp-row">
        <p><strong>{item.title}</strong> · {item.message}
          {item.until && <> · до {new Date(item.until).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</>}</p>
        <button type="button" onClick={()=>open(item)}>{item.order?'К заказу':'К заявке'}</button>
      </div>)}
      {data.moreAlerts && <p>Показаны первые 20 напоминаний.</p>}
    </details>}
  </aside>;
}
