import { askText } from '../utils/actionDialogs';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { selectRegulatoryRecords } from '../utils/regulatoryRecordScope';
import { Bot, Check, Eye, Plus, Search, X } from 'lucide-react';
import { API } from '../api';
import { createTbEntryForm } from '../features/project-operations/projectOperationInitialForms';

export default function ProjectSafetyJournalPanel({
  project,
  projectName, user, users=[], refreshData,
  tbJournal = [],
  showForm,
  setShowForm,
  newTbEntry,
  setNewTbEntry,
  newParticipant,
  setNewParticipant,
  listSearch,
  setListSearch,
  tbTypes = [],
  tbInstructions = {},
  saveTbEntry,
  matchSearch,
  showPreview,
  buildTBContent,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnR,
}) {
  const [notice,setNotice]=useState('');
  const [updating,setUpdating]=useState(false);
  const change=async(entry,operation)=>{
    const reason=operation==='cancel'?(await askText('Причина аннулирования'))?.trim():undefined;
    if (updating || (operation==='cancel' && !reason)) return;
    setUpdating(true);setNotice('');
    try {
      const response=await fetch(API+'/tb-journal/'+entry.id+'/'+operation,{method:'POST',
        headers:{'Content-Type':'application/json','X-Company-Id':String(project.companyId),'X-Company-Mode':'company'},
        body:JSON.stringify({reason})});
      if (!response.ok) throw new Error();
      await refreshData?.();
    } catch {setNotice('Обновите журнал и проверьте, сохранилось ли изменение.');}
    finally {setUpdating(false);}
  };
  const formOpen = showForm === 'tb';
  const session = useRef(0);
  const form = useRef(newTbEntry);
  form.current = newTbEntry;
  const pendingName = useRef(newParticipant);
  pendingName.current = newParticipant;
  const projectKey = JSON.stringify([project?.companyId, project?.id]);
  const previousProject = useRef(projectKey);
  useLayoutEffect(() => {
    if (previousProject.current !== projectKey) setNewParticipant('');
    previousProject.current = projectKey;
  }, [projectKey, setNewParticipant]);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  useLayoutEffect(() => {
    session.current += 1;
    savingRef.current = false;
    setSaving(false);
    if (form.current.aiLoading) setNewTbEntry(prev => ({ ...prev, aiLoading: false }));
    return () => { session.current += 1; };
  }, [project?.id, project?.companyId, formOpen, setNewTbEntry]);
  const snapshot = value => JSON.stringify({ ...value, aiLoading: undefined });
  const projectEntries = selectRegulatoryRecords(tbJournal, project);
  const visibleEntries = projectEntries.filter(entry => (
    matchSearch(listSearch, entry.type, entry.instructionText, entry.masterName, entry.instructor)
  ));

  const selectedTypeMeta = tbTypes.find(item => item.value === newTbEntry.type);
  const extraInstructionTypes = Object.keys(tbInstructions).filter(key => !tbTypes.find(item => item.value === key));

  const generateInstruction = async () => {
    const startedSession = session.current, startedDraft = snapshot(form.current);
    setNewTbEntry(prev => ({...prev, aiLoading: true}));
    try {
      const res = await fetch(API + '/tb-journal/ai-generate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({instructionType: newTbEntry.type, projectId: project.id, projectName, workContext: (newTbEntry.program || '').trim()}),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.detail || 'Ошибка');
      }
      const data = await res.json();
      if (session.current !== startedSession) return;
      setNewTbEntry(prev => snapshot(prev) === startedDraft
        ? {...prev, instructionText: data.instructionText || '', aiLoading: false}
        : {...prev, aiLoading: false});
    } catch (error) {
      if (session.current !== startedSession) return;
      if (snapshot(form.current) === startedDraft) alert('AI: ' + error.message);
      setNewTbEntry(prev => ({...prev, aiLoading: false}));
    }
  };

  const name = (newParticipant || '').trim();
  const participants = newTbEntry.participants || [];
  const withPending = name ? [...participants, name] : participants;
  const addParticipant = () => {
    if (!name) return;
    setNewTbEntry({...newTbEntry, participants: withPending});
    setNewParticipant('');
  };

  const saveEntry = async () => {
    if (savingRef.current) return;
    const startedSession = session.current, startedDraft = snapshot(form.current);
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = await saveTbEntry({...newTbEntry, participants: withPending,
        project: projectName, projectId: project.id, companyId: project.companyId}, {
        onError: error => {
          if (session.current === startedSession && snapshot(form.current) === startedDraft) {
            alert('Сохранение инструктажа не подтверждено: ' + error.message);
          }
        },
      });
      if (!saved || session.current !== startedSession || snapshot(form.current) !== startedDraft
          || pendingName.current !== newParticipant) return;
      setNewParticipant('');
      setShowForm(false);
      setNewTbEntry(createTbEntryForm());
    } finally {
      if (session.current === startedSession) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };

  return (
    <div>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px'}}>
        <b style={{color: C.text}}>Журнал ТБ</b>
        {notice && <span role="alert">{notice}</span>}
        {!!projectEntries.length && <button style={btnB} type="button" onClick={()=>
          showPreview(profile => projectEntries.map(entry=>buildTBContent(entry, profile)).join('<div style="break-before:page"></div>'),'Журнал ТБ', project)}>Печать журнала</button>}
        <button onClick={() => setShowForm(formOpen ? false : 'tb')} style={btnO}>
          <Plus size={14}/>Добавить
        </button>
      </div>

      {formOpen && (
        <div style={{...card, padding: '16px', marginBottom: '16px', backgroundColor: C.bg}}>
          <select
            value={newTbEntry.type}
            onChange={event => setNewTbEntry({...newTbEntry, type: event.target.value})}
            style={inp}
          >
            {tbTypes.map(item => <option key={item.value} value={item.value}>{item.value}</option>)}
            {extraInstructionTypes.map(type => <option key={type}>{type}</option>)}
          </select>

          {selectedTypeMeta && (
            <p style={{fontSize: '10px', color: C.textMuted, margin: '0 0 8px', padding: '4px 8px', backgroundColor: C.bg, borderRadius: '4px'}}>
              📋 Периодичность: <b>{selectedTypeMeta.freq}</b> · {selectedTypeMeta.legal}
            </p>
          )}

          <input
            type="date"
            value={newTbEntry.date}
            onChange={event => setNewTbEntry({...newTbEntry, date: event.target.value})}
            style={inp}
          />
          <textarea
            placeholder="Программа инструктажа (3-5 пунктов)"
            value={newTbEntry.program || ''}
            onChange={event => setNewTbEntry({...newTbEntry, program: event.target.value})}
            style={{...inp, minHeight: '50px', resize: 'vertical'}}
          />

          <div style={{display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px'}}>
            <textarea
              placeholder="Текст инструктажа (можно сгенерировать ИИ →)"
              value={newTbEntry.instructionText || ''}
              onChange={event => setNewTbEntry({...newTbEntry, instructionText: event.target.value})}
              style={{...inp, minHeight: '80px', flex: 1, marginBottom: 0, resize: 'vertical'}}
            />
            <button
              disabled={newTbEntry.aiLoading}
              onClick={generateInstruction}
              style={{
                ...btnB,
                backgroundColor: '#10b981',
                color: 'white',
                borderColor: '#059669',
                padding: '10px 12px',
                fontSize: '11px',
                opacity: newTbEntry.aiLoading ? 0.6 : 1,
              }}
              title="Сгенерировать текст по ГОСТ через ИИ"
            >
              <Bot size={14}/>{newTbEntry.aiLoading ? '…' : '🤖 ИИ'}
            </button>
          </div>

          <div style={{display: 'flex', gap: '8px', marginBottom: '10px'}}>
            <input
              placeholder="ФИО участника"
              value={newParticipant}
              onChange={event => setNewParticipant(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addParticipant();
                }
              }}
              style={{...inp, marginBottom: 0, flex: 1}}
            />
            <button type="button" aria-label="Добавить" title="Добавить" onClick={addParticipant} style={btnO}>
              <Plus size={14}/>
            </button>
          </div>

          <label>Назначить сотрудникам
            <select multiple style={inp} value={(newTbEntry.participantIds||[]).map(String)}
              onChange={e=>setNewTbEntry({...newTbEntry,participantIds:Array.from(e.target.selectedOptions,o=>Number(o.value))})}>
              {(users||[]).filter(u=>u.active!==false && u.companyId===project.companyId &&
                !['заказчик','технадзор','стройконтроль','поставщик'].includes(u.role)).map(u=>
                <option key={u.id} value={u.id}>{u.name} · {u.role}</option>)}
            </select>
          </label>
          <label>Повторный инструктаж<input type="date" style={inp} value={newTbEntry.repeatOn||''}
            onChange={e=>setNewTbEntry({...newTbEntry,repeatOn:e.target.value})}/></label>
          {(newTbEntry.participants || []).map((participant, index) => (
            <div key={index} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', backgroundColor: C.bg, borderRadius: '6px', marginBottom: '4px', border: '1px solid ' + C.border}}>
              <span style={{fontSize: '12px'}}>{participant}</span>
              <button aria-label="Убрать из списка" title="Убрать из списка"
                onClick={() => setNewTbEntry({...newTbEntry, participants: (newTbEntry.participants || []).filter((_, idx) => idx !== index)})}
                style={{...btnR, padding: '2px 6px'}}
              >
                <X size={10}/>
              </button>
            </div>
          ))}

          <div style={{alignItems:'center',flexWrap:'wrap',display: 'flex', gap: '8px', marginTop: '10px'}}>
            <button onClick={saveEntry} disabled={saving} style={btnO}>
              <Check size={14}/>Сохранить
            </button>
            <button onClick={() => setShowForm(false)} style={btnG}>
              <X size={14}/>Отмена
            </button>
          </div>
        </div>
      )}

      <div style={{position: 'relative', marginBottom: '10px'}}>
        <Search size={13} style={{position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted}}/>
        <input
          placeholder="🔍 Поиск инструктажа"
          value={listSearch}
          onChange={event => setListSearch(event.target.value)}
          style={{...inp, marginBottom: 0, paddingLeft: '30px', fontSize: '12px', padding: '6px 8px 6px 30px'}}
        />
      </div>

      {visibleEntries.map(entry => (
        <div key={entry.id} style={{...card, padding: '14px', marginBottom: '8px'}}>
          <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
            <div>
              <b style={{color: C.text, fontSize: '13px'}}>{entry.type}</b>
              <p style={{color: C.textSec, margin: '2px 0', fontSize: '12px'}}>
                {entry.date + ' · ' + ((entry.participants || []).length+(entry.attendance?.members?.length||0)) + ' участников'}
              </p>
            </div>
            <Attendance {...{entry,user,change,updating,btnG}}/>
            <button onClick={() => showPreview(profile => buildTBContent(entry, profile), 'Журнал ТБ', entry)} style={btnB}>
              <Eye size={14}/>ЖТБ
            </button>
          </div>
        </div>
      ))}

      {projectEntries.length === 0 && (
        <p style={{color: C.textMuted, textAlign: 'center', padding: '20px'}}>Записей нет</p>
      )}
    </div>
  );
}

function Attendance({entry,user,change,updating,btnG}) {
  const {members=[],repeatOn,cancelledAt,reason}=entry.attendance || {};
  if(cancelledAt) return <p>Аннулировано · {reason}</p>;
  const waiting=members.filter(m=>!m.confirmedAt);
  const due=repeatOn && repeatOn<=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
  return <div>
    {!!members.length && <p>Не прошли · {waiting.map(m=>m.name).join(', ') || 'нет'}</p>}
    {repeatOn && <p>{due?'Пора повторить':'Повторный инструктаж'} · {repeatOn}</p>}
    {waiting.some(m=>m.userId===user?.id) &&
      <button style={btnG} disabled={updating} onClick={()=>change(entry,'confirm')}>Ознакомлен</button>}
    {user?.role==='директор' &&
      <button style={btnG} disabled={updating} onClick={()=>change(entry,'cancel')}>Аннулировать</button>}
  </div>;
}
