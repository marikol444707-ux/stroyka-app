import {useEffect,useState} from 'react';
import useConnectionRequests from '../participant-support/useConnectionRequests';
import ConnectionRequestList,{connectionDate} from '../participant-support/ConnectionRequestList';

export const SUPPLIER_INVITE_CODE_KEY='stroyka.supplierInviteCode';

export default function SupplierBuyerConnectionRequests({API,user,onChanged}) {
  const path=API+'/supplier/connection-requests';
  const state=useConnectionRequests(path,user?.id+':'+user?.role);
  const [code,setCode]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    try{
      const stored=window.sessionStorage.getItem(SUPPLIER_INVITE_CODE_KEY)||'';
      if(stored){setCode(stored);window.sessionStorage.removeItem(SUPPLIER_INVITE_CODE_KEY);}
    }catch(_){}
  },[]);
  const redeem=async event=>{
    event.preventDefault();
    setNotice('');
    const response=await fetch(API+'/supplier/invite-redemptions',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok){setNotice(typeof data.detail==='string'?data.detail:'Не удалось подключить компанию');return;}
    setCode('');
    setNotice('Компания подключена к вашему кабинету.');
    if(onChanged)onChanged();
  };
  const decide=(item,action)=>state.send(path+'/'+item.id+'/'+action,{expectedVersion:item.version,confirmed:true},
    action==='accept'?'Компания подключена к вашему кабинету.':'Запрос отклонён.',onChanged);
  return <section className="connection-requests" aria-label="Подключение к покупателям">
    <h3>Подключение к покупателям</h3>
    <p>Подтвердить связь может владелец кабинета. Подключение не меняет ваш аккаунт и не переносит старые документы из других карточек.</p>
    <form onSubmit={redeem}>
      <label htmlFor="supplier-invite-code">Код приглашения другой фирмы</label>
      <input id="supplier-invite-code" value={code} onChange={event=>setCode(event.target.value)} />
      <button type="submit" disabled={state.busy||!code.trim()}>Подключить фирму</button>
    </form>
    {notice&&<p role="status">{notice}</p>}
    <ConnectionRequestList state={state}>
      {!state.items.length&&<p>Новых запросов нет.</p>}
      <ul className="connection-requests__list">{state.items.map(item=><li key={item.id}>
        <strong>{item.companyName}</strong><p>Кабинет: {item.supplierName} · ИНН {item.inn||'не указан'}</p>
        <p>Ответьте до {connectionDate(item.expiresAt)}. Документы будут доступны по их адресатам и назначениям вашей команды.</p>
        <div className="connection-requests__actions">
          <button type="button" disabled={state.busy} onClick={()=>decide(item,'accept')}>Подключить покупателя</button>
          <button type="button" disabled={state.busy} onClick={()=>decide(item,'decline')}>Отказаться</button>
        </div>
      </li>)}</ul>
    </ConnectionRequestList>
  </section>;
}
