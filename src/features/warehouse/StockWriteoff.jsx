import {confirmedWriteoff} from './writeoffConfirmation';
import React,{useRef,useState} from 'react';
import { inspectionAdmission } from '../../utils/materialAdmission';

export default function StockWriteoff({API,companyId,stock,rows,refreshData,btnO,inp,inspections=[],projects=[]}) {
  const [open,setOpen]=useState(false);
  const [id,choose]=useState('');
  const [lotId,setLot]=useState('');
  const [quantity,setQuantity]=useState('');
  const [reason,setReason]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const admissionFor = (item) => {
    if (stock !== 'project' || !item) return { usable: Number(item?.quantity || 0), reason: '' };
    const project = (projects || []).find(p => p.name === item.project && Number(p.companyId ?? p.company_id) === Number(companyId))
      || { name: item.project, companyId };
    return inspectionAdmission({ inspections, material: item, project, stockQty: item.quantity });
  };
  const options=(rows||[]).filter(r=>Number(r.companyId)===Number(companyId)&&Number(r.quantity)>0);
  const row=options.find(r=>String(r.id)===id);
  const admission = admissionFor(row);
  const lots=row?.lots||[];
  const lot=lots.find(l=>String(l.id)===lotId);
  const maxQty = stock === 'project' ? Math.min(Number(row?.quantity || 0), Number(admission.usable || 0) + Number(admission.rejected || 0)) : Number(row?.quantity || 0);
  const pendingBlocked = stock === 'project' && admission.reason === 'Ждёт входного контроля' && Number(quantity) > Number(admission.usable || 0);
  const valid=row && (!lots.length || (lot && Number(quantity)<=Number(lot.available))) && Number(quantity)>0 && Number(quantity)<=Number(row.quantity) && Number(quantity)<=maxQty && !pendingBlocked && reason.trim();
  const submit=async e=>{
    e.preventDefault();
    if (!valid || pending.current) return;
    pending.current=true;
    setBusy(true);
    setNotice('');
    try {
      const response=await fetch(API+'/warehouse-main/writeoff',{method:'POST',
        headers:{'Content-Type':'application/json','X-Company-Id':String(companyId),'X-Company-Mode':'company'},
        body:JSON.stringify({stock,...(lot?{lotId:lot.id}:{}),id:row.id,expected:row.quantity,reason:reason.trim(),quantity:Number(quantity)})});
      const data=await response.json();
      const expected = Number(row.quantity) - Number(quantity);
      const confirmed = confirmedWriteoff(data) &&
        Math.abs(data.remaining - expected) <= Number.EPSILON * Math.max(1, Number(row.quantity));
      if (!response.ok || !confirmed) {
        setNotice(typeof data?.detail==='string'?data.detail:'Нет подтверждения. Проверьте историю склада перед повтором.');
        return;
      }
      choose(''); setLot(''); setReason(''); setQuantity('');
      setNotice('Списано. Остаток '+data.remaining+' '+row.unit+' · запись №'+data.historyId);
      try { await refreshData(); } catch {setNotice('Списано. Обновите остатки перед следующей операцией.');}
    } catch {setNotice('Нет подтверждения. Проверьте историю склада перед повтором.');}
    finally { pending.current=false; setBusy(false); }
  };
  return <section style={{marginBottom:12}}>
    <button type="button" style={{...btnO,marginBottom:8}} aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}>Списание материалов</button>
    <form hidden={!open} onSubmit={submit} style={{display:open?'grid':'none',gap:8,maxWidth:540}}>
      <fieldset disabled={busy} style={{display:'grid',gap:8,padding:0,margin:0,border:0,minWidth:0}}>
      <label>Остаток для списания<select style={inp} value={id} onChange={e=>{choose(e.target.value);setLot('');setQuantity('');}}>
        <option value="">{options.length?'Выберите материал':'Нет доступных остатков'}</option>
        {options.map(r=>{
          const info = admissionFor(r);
          const suffix = info.reason ? ' · ' + info.reason : '';
          return <option value={r.id} key={r.id}>{[r.project,r.workPackage,r.name,r.quantity+' '+r.unit].filter(Boolean).join(' · ') + suffix}</option>;
        })}
      </select></label>
      {lots.length>0 && <label>Приходная партия<select value={lotId} style={inp} onChange={e=>setLot(e.target.value)}>
        <option value="">Выберите партию для списания</option>
        {lots.map(l=><option key={l.id} disabled={Number(l.available)<=0} value={l.id}>№{l.id} · накладная №{l.invoice} · доступно {l.available} {row.unit}</option>)}
      </select></label>}
      {row && admission.reason && <p role="status">{admission.reason}. На складе {row.quantity} {row.unit}, допущено {admission.usable} {row.unit}.</p>}
      <label>Списать количество<input type="number" inputMode="decimal" min="0.000001" step="0.000001"
        max={row?.quantity} style={inp} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
      <label>Причина списания<input style={inp} maxLength={40} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <button disabled={!valid || busy} type="submit" style={btnO}>{busy?'Сохраняем…':'Сохранить списание'}</button>
      <button type="button" style={{...btnO,background:'#475569'}} disabled={busy} onClick={()=>{setOpen(false); choose('');setLot('');setReason('');setQuantity('');setNotice('');}}>Отмена</button>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
    </form>
  </section>;
}
