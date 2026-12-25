import SubmitButton from './common/SubmitButton';
import React from 'react';
import { Check, Plus, X } from 'lucide-react';
import { API } from '../api';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { openOrCreateSourceAssignment, sourceAssignmentPayload } from '../features/assignments/openSourceAssignment';

export default function ProjectPrescriptionsPanel({
  projectId,
  projectName,
  prescriptionsList = [],
  inspectionOrders = [],
  workJournal = [],
  showForm,
  setShowForm,
  newPrescription,
  setNewPrescription,
  savePrescription,
  loadAll,
  uploadPhoto, fileSrc, setShowPhotoModal,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnGr,
  badge,
  doPrint,
  createAiTask,
  navigateTo,
  user,
  companyId,
}) {
  const linkState = React.useContext(AssignmentLink);
  const setAssignmentLink = Array.isArray(linkState) ? linkState[1] : null;
  const prescriptions = prescriptionsList.filter(item => (
    projectId && item.projectId ? Number(item.projectId) === Number(projectId) : String(item.projectName || '').trim() === String(projectName || '').trim()
  ));
  const orders = (inspectionOrders || []).filter(item => (
    projectId && item.projectId ? Number(item.projectId) === Number(projectId) : String(item.projectName || '').trim() === String(projectName || '').trim()
  ));
  const unified = [
    ...prescriptions.map(item => ({
      key: 'prescription-' + item.id, source: item.issuedByRole || 'Предписание', title: item.violation,
      deadline: item.deadline, responsible: item.responsible, priority: item.priority, status: item.status,
      history: item.fixNotes, workJournalId: item.workJournalId,
    })),
    ...orders.map(item => ({
      key: 'gsn-' + item.id, source: item.body || 'ГСН', title: item.description,
      deadline: item.deadline, responsible: item.responsible, priority: item.priority, status: item.status,
      history: item.response, workJournalId: null,
    })),
  ].sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
  const formOpen = showForm === 'prescription';

  const [answers,setAnswers]=React.useState({});
  const [busy,setBusy]=React.useState(false);
  const markFixed = async id => {
    const {note='',file}=answers[id]||{};
    if (!note.trim()) return window.alert('Опишите устранение');
    setBusy(true);
    try {
      const photo=file ? await uploadPhoto(file,{projectId,projectName,context:'prescriptions'}) : '';
      if (file && !photo) throw new Error('Не удалось загрузить фото');
      const response=await fetch(API+'/prescriptions/'+id,{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({status:'На проверке',fixNotes:note.trim(),fixPhotoUrl:photo}),
      });
      if(!response.ok) throw new Error((await response.json()).detail||'Ошибка сохранения');
      setAnswers(prev=>({...prev,[id]:{}}));
      await loadAll();
    } catch(e){window.alert(e.message);}
    finally {setBusy(false);}
  };

  const statusColor = (status) => (
    status === 'Закрыто' ? C.success : status === 'На проверке' ? C.warning : C.danger
  );

  const statusLight = (status) => (
    status === 'Закрыто' ? C.successLight : status === 'На проверке' ? C.warningLight : C.dangerLight
  );

  const statusBorder = (status) => (
    status === 'Закрыто' ? C.successBorder : status === 'На проверке' ? C.warningBorder : C.dangerBorder
  );

  return (
    <div>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px'}}>
        <b style={{color: C.text}}>Предписания</b>
        <button onClick={() => setShowForm(formOpen ? false : 'prescription')} style={btnO}>
          <Plus size={14}/>Выдать
        </button>
      </div>

      {formOpen && (
        <div style={{...card, padding: '16px', marginBottom: '16px', backgroundColor: C.bg}}>
          <input
            placeholder="Номер предписания"
            value={newPrescription.number}
            onChange={event => setNewPrescription({...newPrescription, number: event.target.value})}
            style={inp}
          />
          <textarea
            placeholder="Описание нарушения *"
            value={newPrescription.violation}
            onChange={event => setNewPrescription({...newPrescription, violation: event.target.value})}
            style={{...inp, height: '80px', resize: 'vertical'}}
          />
          <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,180px),1fr))', gap: '8px'}}>
            <input
              type="date"
              placeholder="Устранить до"
              value={newPrescription.deadline}
              onChange={event => setNewPrescription({...newPrescription, deadline: event.target.value})}
              style={{...inp, marginBottom: 0}}
            />
            <input
              placeholder="Ответственный"
              value={newPrescription.responsible}
              onChange={event => setNewPrescription({...newPrescription, responsible: event.target.value})}
              style={{...inp, marginBottom: 0}}
            />
            <select
              aria-label="Приоритет"
              value={newPrescription.priority || 'Замечание'}
              onChange={event => setNewPrescription({...newPrescription, priority: event.target.value})}
              style={{...inp, marginBottom: 0}}
            >
              {['Критичное', 'Важное', 'Замечание'].map(value => <option key={value}>{value}</option>)}
            </select>
          </div>
          <div style={{alignItems:'center',flexWrap:'wrap',display: 'flex', gap: '8px', marginTop: '10px'}}>
            <SubmitButton onClick={() => savePrescription(projectName)} style={btnO}>
              <Check size={14}/>Выдать
            </SubmitButton>
            <button onClick={() => setShowForm(false)} style={btnG}>
              <X size={14}/>Отмена
            </button>
          </div>
        </div>
      )}

      {unified.length > 0 && (
        <div style={{...card, padding: 0, overflow: 'auto', marginBottom: 12}}>
          <table style={{width: '100%', borderCollapse: 'collapse', fontSize: 12}}>
            <thead>
              <tr>
                {['Источник', 'Срок', 'Ответственный', 'Приоритет', 'Статус', 'История'].map(label => (
                  <th key={label} style={{textAlign: 'left', padding: 8}}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {unified.map(item => (
                <tr key={item.key}>
                  <td style={{padding: 8}}>{item.source}</td>
                  <td style={{padding: 8}}>{item.deadline || '—'}</td>
                  <td style={{padding: 8}}>{item.responsible || '—'}</td>
                  <td style={{padding: 8}}>{item.priority || '—'}</td>
                  <td style={{padding: 8}}>{item.status || 'Открыто'}</td>
                  <td style={{padding: 8}}>{item.history || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {prescriptions.map(item => (
        <div key={item.id} style={{...card, padding: '14px', marginBottom: '8px', borderLeft: '3px solid ' + statusColor(item.status)}}>
          <div style={{display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, overflowWrap: 'anywhere'}}>
            <div>
              {item.fixNotes && <p>{item.fixNotes}</p>}
              {item.photoUrl && <button onClick={()=>setShowPhotoModal?.(fileSrc ? fileSrc(item.photoUrl.split(',')[0]) : item.photoUrl)}>Фото предписания</button>}
              {item.deadline && String(item.deadline).slice(0,10)<new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'}) && item.status!=='Закрыто' && <b style={{color:C.danger}}> Просрочено </b>}
              <b style={{fontSize: '13px', color: C.text}}>{'Предписание ' + (item.number ? '№' + item.number : '')}</b>
              <p style={{color: C.textSec, margin: '2px 0', fontSize: '12px'}}>{item.violation}</p>
              <p style={{color: C.textMuted, margin: '0', fontSize: '11px'}}>
                {'Выдал: ' + item.issuedBy + (item.priority ? ' · ' + item.priority : '') + (item.deadline ? ' · До: ' + item.deadline : '') + (item.responsible ? ' · Ответственный: ' + item.responsible : '')}
                {item.workJournalId ? ' · Работа №' + item.workJournalId + ((workJournal || []).find(row => Number(row.id) === Number(item.workJournalId))?.description ? ' · ' + (workJournal || []).find(row => Number(row.id) === Number(item.workJournalId)).description : '') : ''}
              </p>
            </div>
            <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', minWidth: 0}}>
              <span style={badge(statusColor(item.status), statusLight(item.status), statusBorder(item.status))}>{item.status}</span>
              <button type="button" onClick={() => {
                const html = '<h2>Предписание' + (item.number ? ' № ' + item.number : '') + '</h2><p>Объект: ' + (item.projectName || projectName || '') + '</p><p>' + (item.violation || '') + '</p><p>Срок: ' + (item.deadline || '—') + '</p><p>Статус: ' + (item.status || 'Открыто') + '</p>';
                if (typeof doPrint === 'function') doPrint(html);
              }} style={{...btnG, padding: '4px 8px', fontSize: '11px'}}>Распечатать</button>
              {typeof createAiTask === 'function' && item.status !== 'Закрыто' && (
                <button type="button" disabled={busy} style={{...btnO, padding: '4px 8px', fontSize: '11px'}}
                  onClick={() => openOrCreateSourceAssignment({
                    createAiTask, navigateTo, setAssignmentLink, user, companyId: companyId || item.companyId,
                    payload: sourceAssignmentPayload({
                      projectName: item.projectName || projectName,
                      title: 'Предписание' + (item.number ? ' №' + item.number : ''),
                      description: item.violation || '',
                      assignedRole: 'прораб',
                      assignedTo: item.responsible || '',
                      dueDate: String(item.deadline || '').slice(0, 10),
                      sourceType: 'prescription',
                      sourceId: item.id,
                      prescriptionId: item.id,
                    }),
                  })}>Поручение</button>
              )}
              {['Открыто','В работе'].includes(item.status) && <div style={{display:'grid', gap:8, flexBasis:'100%', minWidth:0, gridTemplateColumns:'minmax(0,1fr)'}}>
                <textarea style={{...inp, width:"100%", minWidth:0, boxSizing:"border-box", minHeight:72, resize:"vertical"}} aria-label="Комментарий об устранении" placeholder="Что исправлено" value={answers[item.id]?.note||''}
                  onChange={e=>setAnswers({...answers,[item.id]:{...answers[item.id],note:e.target.value}})}/>
                <input style={{width:"100%", minWidth:0, boxSizing:"border-box"}} aria-label="Фото устранения" type="file" accept="image/*"
                  onChange={e=>setAnswers({...answers,[item.id]:{...answers[item.id],file:e.target.files[0]}})}/>
                <button disabled={busy} onClick={()=>markFixed(item.id)} style={btnGr}>Устранено</button>
              </div>}
            </div>
          </div>
        </div>
      ))}

      {prescriptions.length === 0 && (
        <p style={{color: C.textMuted, textAlign: 'center', padding: '20px'}}>Предписаний нет</p>
      )}
    </div>
  );
}
