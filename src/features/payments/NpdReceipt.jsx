import React, {useEffect, useRef, useState} from 'react';

export const isNpd = row => /самозан|нпд/i.test([row?.role,row?.employmentType,row?.contractType].join(' '));
export const completeReceipt = value => !!(value?.number?.trim() && value.date && value.fileId);

export default function NpdReceipt({companyId,upload,value={},onChange}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const request=useRef(0);
  useEffect(()=>()=>{request.current++;},[companyId]);
  const attach=async event=>{
    const file=event.target.files?.[0];
    if(!file) return;
    event.target.value='';
    const ticket=++request.current;
    setBusy(true);
    setError('');
    if(value.fileId) onChange({...value,fileId:null});
    try {
      const url=await upload(file,{companyId,context:'npd',projectScoped:false,surfaceError:true});
      if(ticket!==request.current) return;
      const match=String(url).match(/^\/(?:api\/)?tenant-files\/(\d+)\/content$/);
      if(!match) throw Error('Файл чека не сохранён');
      onChange({...value,fileId:Number(match[1])});
    } catch {
      if(ticket===request.current) setError('Не удалось загрузить чек. Выберите файл ещё раз.');
    } finally {
      if(ticket===request.current) setBusy(false);
    }
  };
  return <fieldset disabled={busy} style={{display:'grid',gap:8,minWidth:0,margin:'10px 0'}}>
    <legend>Чек НПД</legend>
    <label>Номер чека <input maxLength={80} value={value.number||''} onChange={e=>onChange({...value,number:e.target.value})}/></label>
    <label>Дата чека <input type="date" value={value.date||''} onChange={e=>onChange({...value,date:e.target.value})}/></label>
    <label>Файл чека<input type="file" disabled={!companyId} accept="image/jpeg,image/png,application/pdf" style={{maxWidth:'100%'}} onChange={attach}/></label>
    {!companyId && <span>Выберите одну компанию</span>}
    {busy ? <span role="status">Загрузка чека…</span> : value.fileId && <span>Файл приложен</span>}
    {error && <span role="alert">{error}</span>}
  </fieldset>;
}
