import { confirmAction } from '../../utils/actionDialogs';
import {useState} from 'react';

function Select({label,choices,empty,value,change}){
  return <label>{label}
    <select value={value} onChange={e=>change(e.target.value)}>
      <option value="">{empty}</option>
      {Object.entries(choices).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select>
  </label>;
}

function Reach({send,url}){
  const [message,setMessage]=useState('');
  const [pending,setPending]=useState(false);
  async function check(){
    setPending(true);
    setMessage('');
    try{
      const response=await send(url);
      const data=await response.json();
      if(!response.ok || typeof data.enough!=='boolean')throw new Error();
      setMessage(data.enough?'Подходит достаточно компаний. Просмотры не гарантированы.':
        'Компаний не хватает. Расширьте аудиторию, снизьте минимум или оставьте один вариант.');
    }catch{setMessage('Не удалось оценить охват. Проверьте минимум и повторите попытку.');}
    finally{setPending(false);}
  }
  return <>
    <button type="button" disabled={pending} onClick={check}>Проверить охват</button>
    <p role="status">{pending?'Проверяем охват…':message}</p>
  </>;
}

export function Audience({draft,options,change,send,path}){
  const target=draft.target;
  const url=path+'/reach?'+new URLSearchParams({...target,minimum:draft.minimum,alternative:!!draft.alternative.trim()});
  return <fieldset>
    <legend>Аудитория</legend>
    <Select label="Территория поставки" empty="Все территории" choices={options.places}
      value={target.place} change={place=>change('target',{...target,place})}/>
    <Select label="Категория предложения" empty="Без категории" choices={options.categories}
      value={target.category} change={category=>change('target',{...target,category})}/>
    <Select label="Кому показать" empty="Все допущенные роли" choices={options.roles}
      value={target.role} change={role=>change('target',{...target,role})}/>
    <p>Регион включает города из списка. Для двух заголовков нужен минимум компаний на каждый вариант.</p>
    <Reach key={url} send={send} url={url}/>
  </fieldset>;
}

export function PanelPreferences({send,path}){
  const [info,setInfo]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const pref=info?.preferences;
  function change(values){
    setMessage('');
    setInfo({...info,preferences:{...pref,...values}});
  }
  async function sync(save){
    if(busy || (save && !(await confirmAction('Применить настройки просмотра для всей компании?'))))return;
    setBusy(true);
    setMessage('');
    try{
      const response=await send(path,save?{method:'PUT',body:JSON.stringify({...pref,action:'preferences',confirmed:true})}:{});
      const data=await response.json();
      if(!response.ok || !data.preferences){
        if(response.status===403)setInfo(null);
        setMessage(typeof data.detail==='string'?data.detail:'Проверьте доступ к настройкам.');
        return;
      }
      setInfo(data);
      setMessage(save?'Настройки компании сохранены.':'');
    }catch{setMessage('Нет ответа. Загрузите настройки заново.');}
    finally{setBusy(false);}
  }
  async function unmute(item){
    const question=item.advertiser?'Снять ограничение для '+item.name+'? Другие запреты сохранятся.':
      'Снять общий запрет? Отдельно отключённые партнёры останутся отключёнными.';
    if(busy || !(await confirmAction(question)))return;
    setBusy(true);
    setMessage('');
    try{
      const body={action:'unmute',advertiser:item.advertiser,at:item.at,confirmed:true};
      const response=await send(path,{method:'PUT',body:JSON.stringify(body)});
      const data=await response.json();
      if(!response.ok || !Array.isArray(data.restrictions)){
        if(response.status===403)setInfo(null);
        setMessage(typeof data.detail==='string'?data.detail:'Обновите настройки и проверьте ограничения.');
        return;
      }
      setInfo(current=>({...current,restrictions:data.restrictions}));
      setMessage(data.restrictions.some(r=>!r.advertiser)?
        'Ограничение партнёра снято. Общий запрет действует.':'Ограничение снято. Ранее скрытые макеты останутся скрытыми.');
    }catch{setMessage('Нет подтверждения. Загрузите настройки заново.');}
    finally{setBusy(false);}
  }
  function checks(key,choices){
    return Object.entries(choices).filter(([k])=>k!=='директор').map(([k,label])=>
      <label className="mp-check" key={k}>
        <input type="checkbox" checked={pref[key].includes(k)} onChange={e=>change({
          [key]:e.target.checked?[...pref[key],k]:pref[key].filter(x=>x!==k)
        })}/>{label}
      </label>);
  }
  return <fieldset disabled={busy}>
    <button type="button" onClick={()=>sync(false)}>{info?'Загрузить настройки заново':'Настроить интересы и доступ'}</button>
    {info && <>
      {info.restrictions?.length>0 && <fieldset>
        <legend>Действующие ограничения</legend>
        {info.restrictions.map(item=><div className="mp-row" key={item.advertiser}>
          <p>{item.name} · с {new Date(item.at).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'})}</p>
          <button type="button" onClick={()=>unmute(item)}>
            {item.advertiser?'Разрешить · '+item.name:'Снять общий запрет'}
          </button>
        </div>)}
      </fieldset>}
      <Select label="Территория компании" choices={info.options.places} empty="Не указана" value={pref.place}
        change={place=>change({place})}/>
      <p>Без территории доступны только предложения для всех территорий. Без отметок принимаются все категории.</p>
      <fieldset><legend>Что интересно компании</legend>
        <div className="mp-grid">{checks('interests',info.options.categories)}</div>
      </fieldset>
      <fieldset><legend>Кто ещё может смотреть макеты</legend>
        {checks('roles',info.options.roles)}
        <p>Директор сохраняет доступ к настройкам. Права в снабжении остаются прежними.</p>
      </fieldset>
      <button type="button" className="mp-main" onClick={()=>sync(true)}>Сохранить настройки</button>
    </>}
    {message && <p role="status">{message}</p>}
  </fieldset>;
}
