import React from 'react';
import { sendWorkBatch, clearWorkBatch, workBatchScope } from '../work-material-accounting/workCommands';

export function remainingManualVolume(item, journal, userId) {
  const relevant = (journal || []).filter(row =>
    Number(row.contractItemId) === item.contractItemId && Number(row.companyId) === item.companyId
    && Number(row.projectId) === item.projectId && Number(row.masterId) === Number(userId));
  const sum = rows => rows.reduce((total, row) => total + Math.max(0, Number(row.quantity) || 0), 0);
  const confirmed = Math.max(Number(item.confirmedQuantity) || 0, sum(relevant.filter(row => row.status === 'Подтверждено')));
  const outstanding = sum(relevant.filter(row => !['Подтверждено','Отклонено','Аннулировано'].includes(row.status)));
  return {confirmed, outstanding, available: Math.max(0, Number(item.quantity) - confirmed - outstanding)};
}

const emptyDraft = today => ({quantity:'', date:today, roomId:'', comment:'', noMaterials:false});

export default function ManualWorkAssignmentsPanel({items, project, rooms = [], journal, user, companyContext,
  API, C, today, refreshData, materialV2}) {
  const [selectedId, setSelectedId] = React.useState(null);
  const [draft, setDraft] = React.useState(() => emptyDraft(today));
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  const [uncertain, setUncertain] = React.useState(false);
  const sending = React.useRef(false);
  const selected = items.find(item => item.contractItemId === selectedId);
  const volume = selected ? remainingManualVolume(selected,journal,user.id) : null;
  const exactRooms = rooms.filter(room => Number(room.projectId ?? room.project_id) === Number(project?.id)
    && Number(room.companyId ?? room.company_id) === Number(companyContext?.selectedCompanyId));
  const qty = Number(draft.quantity);
  const canSend = selected && Number.isFinite(qty) && qty > 0 && qty <= volume.available
    && Number(selected.priceBrigade) > 0 && draft.date && draft.date <= today
    && draft.noMaterials && (!rooms.length || exactRooms.some(room => String(room.id) === draft.roomId));
  const patch = (name, value) => setDraft(prev => ({...prev,[name]:value}));
  async function submit(event) {
    event.preventDefault();
    if (!canSend || sending.current || uncertain) return;
    sending.current = true;
    setBusy(true); setError(''); setMessage('');
    const room = exactRooms.find(row => String(row.id) === draft.roomId);
    const scope = workBatchScope(companyContext,user);
    const payload = {
      contractItemId:selected.contractItemId, masterId:user.id, masterName:user.name,
      project:project.name, projectId:selected.projectId,
      description:selected.name, unit:selected.unit, quantity:qty, workPackage:selected.workPackage,
      date:draft.date, roomId:room ? Number(room.id) : null, roomName:room?.name || '',
      comment:draft.comment, materialsUsed:[], estimateId:null, estimateItemKey:'',
    };
    let confirmed = false;
    try {
      if (materialV2) {
        await sendWorkBatch({API,scope,commands:[{path:'/work-journal',method:'POST',payload}]});
      } else {
        const response = await fetch(API+'/work-journal',{method:'POST',credentials:'include',headers:{
          'Content-Type':'application/json','X-Company-Mode':'company','X-Company-Id':String(scope.companyId)
        },body:JSON.stringify(payload)});
        const result = await response.json().catch(() => null);
        if (!response.ok) {
          if (response.status >= 500) setUncertain(true);
          throw new Error(typeof result?.detail === 'string' ? result.detail : 'Не удалось отправить работу');
        }
        if (!(Number(result?.id) > 0)) { setUncertain(true); throw new Error('Сервер не подтвердил запись'); }
      }
      confirmed = true;
      setSelectedId(null); setDraft(emptyDraft(today));
      setMessage('Работа отправлена на проверку.');
      if (typeof refreshData === 'function') await refreshData();
      if (materialV2) clearWorkBatch(scope);
    } catch (e) {
      if (confirmed) {
        setUncertain(true);
        setError('Запись принята, но список не обновился. Обновите страницу.');
      } else {
        if (!materialV2 && e instanceof TypeError) setUncertain(true);
        setError((e?.message || 'Не удалось отправить работу') + (materialV2 ? '. Если отправка сохранена, используйте восстановление выше.' : ''));
      }
    } finally {sending.current=false;setBusy(false);}
  }
  const inputStyle = {width:'100%',boxSizing:'border-box',padding:'8px',border:'1px solid '+C.border,
    borderRadius:8,background:C.bgWhite,color:C.text,font:'inherit'};
  return <section aria-label="Работы вне сметы" style={{border:'1px solid '+C.border,borderRadius:12,padding:12,margin:'12px 0',color:C.text}}>
    <h3 style={{fontSize:15,margin:'0 0 10px'}}>Мои работы вне сметы ({items.length})</h3>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" style={{color:C.warning}}>{error}</p>}
    {uncertain && <p role="alert">Перед повторной отправкой обновите журнал и проверьте наличие записи.</p>}
    {items.map(item => {
      const rowVolume = remainingManualVolume(item,journal,user.id);
      return <div key={item.contractItemId} style={{padding:'10px 0',borderTop:'1px solid '+C.border}}>
        <div style={{fontWeight:700,overflowWrap:'anywhere'}}>{item.name}</div>
        <div style={{fontSize:12,color:C.textSec}}>Вне сметы · договор №{item.contractId} · {item.workPackage}</div>
        <div style={{fontSize:12,marginTop:5}}>Назначено: {item.quantity} {item.unit} · принято: {rowVolume.confirmed} · на проверке/доработке: {rowVolume.outstanding}</div>
        <div style={{fontSize:12,marginTop:5}}>Доступно: {rowVolume.available} {item.unit} · {Number(item.priceBrigade || 0).toLocaleString('ru-RU')} ₽/{item.unit}</div>
        <button type="button" disabled={busy || uncertain || !(rowVolume.available>0) || !(Number(item.priceBrigade)>0)}
          onClick={()=>{setSelectedId(item.contractItemId);setDraft(emptyDraft(today));setMessage('');setError('');}}
          style={{...inputStyle,marginTop:8,fontWeight:700}}>Сделано</button>
        {selectedId === item.contractItemId && <form onSubmit={submit} style={{display:'grid',gap:9,marginTop:10}}>
          <label>Объём ({item.unit})<input required type="number" step="any" min="0" max={rowVolume.available}
            value={draft.quantity} onChange={e=>patch('quantity',e.target.value)} style={inputStyle} disabled={busy}/></label>
          <label>Дата<input required type="date" max={today} value={draft.date} onChange={e=>patch('date',e.target.value)} style={inputStyle} disabled={busy}/></label>
          {rooms.length > 0 && <label>Помещение<select required value={draft.roomId} onChange={e=>patch('roomId',e.target.value)} style={inputStyle} disabled={busy}>
            <option value="">Выберите помещение</option>{exactRooms.map(room=><option key={room.id} value={room.id}>{room.name}</option>)}
          </select></label>}
          <label>Комментарий<textarea value={draft.comment} onChange={e=>patch('comment',e.target.value)} style={inputStyle} disabled={busy}/></label>
          <label><input type="checkbox" checked={draft.noMaterials} onChange={e=>patch('noMaterials',e.target.checked)} disabled={busy}/> Материалы не расходовали</label>
          <div style={{fontSize:12,color:C.textSec}}>Пока доступна отправка разовой работы без списания материалов.</div>
          <button type="submit" disabled={!canSend || busy || uncertain} style={{...inputStyle,fontWeight:700}}>Отправить на проверку</button>
          <button type="button" disabled={busy} onClick={()=>setSelectedId(null)} style={inputStyle}>Отмена</button>
        </form>}
      </div>;
    })}
  </section>;
}
