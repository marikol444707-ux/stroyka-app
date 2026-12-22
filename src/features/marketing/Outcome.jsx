import {downloadPlacementCsv} from './placementCsv';
import {useEffect,useRef} from 'react';
import {rub,printDocument} from './placementDocuments';

export function VisibleCard({send,ticket,children}){
  const target=useRef(null);
  useEffect(()=>{
    if(!ticket || !window.IntersectionObserver)return;
    let timer,visible=false,recorded=false;
    function schedule(){
      clearTimeout(timer);
      if(!recorded && visible && !document.hidden){
        timer=setTimeout(()=>{
          if(!visible || document.hidden || recorded)return;
          recorded=true;
          send('/users/marketing-sample',{method:'PUT',body:JSON.stringify({action:'visible',ticket})})
            .catch(()=>{});
        },1100);
      }
    }
    const observer=new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting && entry.intersectionRatio>=0.5;
      schedule();
    },{threshold:[0,0.5]});
    observer.observe(target.current);
    document.addEventListener('visibilitychange',schedule);
    return ()=>{
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange',schedule);
    };
  },[send,ticket]);
  return <div ref={target}>{children}</div>;
}

export function Outcome({row,owner=false}){
  const s=row.stats;
  const closed=row.state.closed;
  return <div className="mp-outcome">
    {closed && owner && <p>Оказано за вычетом ИИ и обязательных платежей · <strong>
      {rub(closed.provided-closed.aiCost-closed.fees)}</strong></p>}
    {s && <>
      <h4>Результат размещения · {closed?'на дату закрытия':'до закрытия периода'}</h4>
      <dl>
        <div><dt>Открыли, компаний</dt><dd>{s.opened}</dd></div>
        <div><dt>Увидели, компаний</dt><dd>{s.views}</dd></div>
        <div><dt>Заинтересовались, компаний</dt><dd>{s.interested}</dd></div>
        <div><dt>Запросы КП</dt><dd>{s.requests}</dd></div>
        <div><dt>Ответы</dt><dd>{s.answers}</dd></div>
        <div><dt>Выбранные КП</dt><dd>{s.selected}</dd></div>
        <div><dt>Скрыли, компаний</dt><dd>{s.hidden}</dd></div>
        <div><dt>Жалобы, компаний</dt><dd>{s.complaints}</dd></div>
        <div><dt>Цена запроса по акту</dt><dd>{closed && s.requests?rub(Math.round(closed.provided/s.requests)):'—'}</dd></div>
      </dl>
      <p>Учитываются только запросы со связью с объявлением. Выбор КП не подтверждает оплату.</p>
      <button type="button" onClick={()=>printDocument(row,'Отчёт')}>Распечатать отчёт</button>
      <button type="button" onClick={()=>downloadPlacementCsv(row)}>Скачать отчёт CSV</button>
    </>}
  </div>;
}
