import {useState} from 'react';

function Decision({item,apply}){
  const [reason,setReason]=useState('');
  const title=item.blocked?'Снять блокировку':'Приостановить размещения';
  return <article>
    <div className="mk-row">
      <strong>{item.name}</strong>
      <b className={item.blocked?'mk-suspended':''}>{item.blocked?'Приостановлено':'Разрешено'}</b>
    </div>
    <p>Новых заявок · {item.pending} · Включено и запланировано · {item.enabled} · На проверке · {item.reviews}</p>
    <label>Причина решения по {item.name}
      <input value={reason} maxLength={240} onChange={e=>setReason(e.target.value)}/>
    </label>
    <button type="button" disabled={reason.trim().length<4} onClick={()=>apply(item,reason.trim())}>
      {title} · {item.name}
    </button>
    {item.history.length>0 && <details>
      <summary>Последние решения · МСК</summary>
      {item.history.map(h=><p key={h.revision}>
        {new Date(h.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} · {h.blocked?
          'Блокировка, остановлено '+h.stopped:'Блокировка снята'} · {h.reason}
      </p>)}
    </details>}
  </article>;
}

export default function AdvertiserModeration({items,apply}){
  if(!items?.length)return null;
  return <details className="mk-moderation">
    <summary>Управление рекламодателями · приостановлено {items.filter(i=>i.blocked).length} из {items.length}</summary>
    <p>Остановка действует на все активные и запланированные показы выбранной компании в этом кабинете.
      Брони сохраняют исходные сроки. Сверка, отмена и возврат доступны. Снятие блокировки не возобновляет показ.</p>
    <p>Причина видна только владельцу. Укажите не меньше четырёх символов без персональных данных.</p>
    <div className="mk-moderation-list">
      {items.map(item=><Decision key={item.id+'-'+item.revision} item={item} apply={apply}/>)}
    </div>
  </details>;
}
