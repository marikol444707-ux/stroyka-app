import {useState} from 'react';
import {rub} from './placementDocuments';

const events={offer:'Расчёт направлен',settlementDecision:'Решение по расчёту',accept:'Цена предложена',decision:'Решение рекламодателя',statement:'Сверка выписки',payment:'Поступление',reverse:'Отмена поступления',
  refund:'Возврат',register:'Проверка маркировки',approve:'Согласование площадкой',launch:'Разрешение показа',
  pause:'Пауза',cancel:'Отмена заказа',stopAll:'Общая остановка',complaint:'Жалоба',resolve:'Сверка замечания',
  moderation:'Площадка приостановила размещение',shift:'Перенос',close:'Период закрыт',draftChanged:'Изменение макета'};

export function CampaignSearch({owner=false,apply}){
  const [query,setQuery]=useState('');
  const [tab,setTab]=useState('all');
  return <div className="mp-search">
    <label>{owner?'Партнёр, заголовок или номер':'Поиск по заголовку'}
      <input type="search" maxLength={80} value={query} onChange={e=>setQuery(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();apply(query,tab);}}}/></label>
    <label>Показать<select value={tab} onChange={e=>{setTab(e.target.value);apply(query,e.target.value);}}>
      <option value="all">Все</option>
      {owner?<option value="attention">Требуют проверки</option>:<>
        <option value="pending">На рассмотрении</option><option value="returned">Возвращены или отозваны</option>
        <option value="open">Действующие заказы</option><option value="archive">Архив заказов</option>
      </>}
    </select></label>
    <button type="button" onClick={()=>apply(query,tab)}>Найти</button>
    <button type="button" onClick={()=>{setTab('all');setQuery('');apply('','all');}}>Сбросить</button>
  </div>;
}

function task(row){
  if(row.status==='closed')return 'Акт готов. Доступна повторная печать.';
  const offer=row.reconciliation?.offer;
  if(offer && row.status!=='review')return ({pending:'Проверьте расчёт площадки.',returned:'Ожидается исправленный расчёт.',
    accepted:'Ожидается сверка возвратов и оформление акта.'})[offer.status];
  if(['expired','cancelled'].includes(row.status))return row.balance>0?'Сверьте с площадкой остаток '+rub(row.balance):'Даты освобождены.';
  if(row.status==='ended')return 'Срок завершён. Ожидается сверка.';
  if(row.blocked)return 'Размещения приостановлены площадкой.';
  if(!row.current)return 'Попросите новую версию макета.';
  if(row.status==='review')return 'Площадка проверяет замечание.';
  if(row.priceAccepted===false)return 'Проверьте предложенные даты и стоимость.';
  const due=row.snapshot.price-row.balance;
  if(due>0)return 'Осталось внести по учебному счёту '+rub(due);
  if(due<0)return 'Переплата '+rub(-due)+' · нужна сверка.';
  if(!row.state.receipt)return 'Поступление учтено. Ожидается регистрация макета.';
  if(!row.agreed)return 'Проверьте финальный макет.';
  return row.status==='running'?'Идёт учебное размещение.':row.status==='scheduled'?'Старт по расписанию.':'Оплачено. Ожидается запуск площадкой.';
}

export function Milestones({row}){
  return <>
    <p className="mp-task">{task(row)}</p>
    {!!row.events?.length && <details><summary>История заказа · МСК</summary>
      {row.events.map(e=><p key={e.revision}>{new Date(e.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} · {events[e.action]||'Изменение заказа'}</p>)}
    </details>}
  </>;
}
