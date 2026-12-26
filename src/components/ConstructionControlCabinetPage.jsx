import ControlOriginals from './ControlOriginals';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../api';
import { C as themeColors } from '../constants/uiTheme';
import { CONSTRUCTION_CONTROL_MENU } from '../features/app-shell/roleMenus';
import { journalRowMatchesProject } from '../features/work-journal/journalProjectMatch';
import { visibleProjectsForUser } from '../utils/accessUtils';
import RoleAppShell from './RoleAppShell';

const positiveId = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

export function recordMatchesProject(row, project) {
  if (!row || !project) return false;
  const projectId = positiveId(project.id);
  const rowProjectId = positiveId(row.projectId ?? row.project_id);
  const companyId = positiveId(project.companyId ?? project.company_id);
  const rowCompanyId = positiveId(row.companyId ?? row.company_id);
  if (companyId && rowCompanyId && companyId !== rowCompanyId) return false;
  if (projectId && rowProjectId) return projectId === rowProjectId;
  const name = String(project.name || '').trim();
  const rowName = String(row.projectName || row.project || '').trim();
  return Boolean(name) && name === rowName;
}

const measureText = (fmtMeasure, quantity, unit) => (
  typeof fmtMeasure === 'function'
    ? fmtMeasure(quantity, unit)
    : [quantity, unit].filter((part) => part !== undefined && part !== null && String(part) !== '').join(' ')
);

export default function ConstructionControlCabinetPage({
  user,
  handleLogout,
  C,
  card = {},
  btnO = {},
  btnG = {},
  inp = {},
  projects,
  workJournal,
  hiddenActs,
  supervisorActs,
  projectDocuments,
  prescriptionsList,
  refreshData,
  appendPhotos,
  fileSrc,
  setShowPhotoModal,
  fmtMeasure,
  doPrint,
}) {
  const colors = { ...themeColors, ...(C || {}) };
  const objects = useMemo(
    () => visibleProjectsForUser(projects || [], user),
    [projects, user],
  );
  const [projectKey, setProjectKey] = useState('');
  const selected = objects.find((project) => String(project.id) === projectKey) || objects[0] || null;
  const [section, setSection] = useState('works');
  const [violation, setViolation] = useState('');
  const [priority, setPriority] = useState('Замечание');
  const [deadline, setDeadline] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [responsible, setResponsible] = useState('');
  const [workJournalId, setWorkJournalId] = useState('');
  const [formError, setFormError] = useState('');
  const [formNotice, setFormNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const refreshRef = useRef(refreshData);
  refreshRef.current = refreshData;

  useEffect(() => {
    const run = refreshRef.current;
    if (typeof run !== 'function') return undefined;
    Promise.resolve(run('project-prescriptions')).catch(() => {});
    return undefined;
    // Remarks are loaded once; issuing a new one refreshes explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const works = selected
    ? (workJournal || []).filter((row) => journalRowMatchesProject(row, selected, objects))
    : [];
  const acts = selected
    ? (hiddenActs || []).filter((row) => recordMatchesProject(row, selected))
    : [];
  const inspections = selected
    ? (supervisorActs || []).filter((row) => recordMatchesProject(row, selected))
    : [];
  const documents = selected
    ? (projectDocuments || []).filter((row) => recordMatchesProject(row, selected))
    : [];
  const remarks = selected
    ? (prescriptionsList || []).filter((row) => recordMatchesProject(row, selected))
    : [];
  const openFile = typeof fileSrc === 'function' ? fileSrc : (value) => value;

  const photos = [...new Set([...works,...acts,...inspections,...remarks]
    .flatMap(row => [row.photoUrl,row.photos,row.fixPhotoUrl])
    .flatMap(field => Array.isArray(field) ? field : String(field || '').split(','))
    .map(url => String(url || '').trim()).filter(Boolean))];
  const [comments,setComments] = useState({});
  const pending = remarks.filter(r=>r.status==='На проверке').length;
  const review = async (id,status)=>{
    const comment=(comments[id]||'').trim();
    if(status==='В работе' && !comment) return setFormError('Укажите причину возврата');
    setSaving(true);
    setFormError('');
    try {
      const res=await fetch(API+'/prescriptions/'+id,{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,comment})});
      if(!res.ok) throw new Error((await res.json()).detail||'Не удалось сохранить решение');
      await refreshRef.current?.('project-prescriptions');
      setComments(prev=>({...prev,[id]:''}));
    } catch(e){setFormError(e.message);}
    finally{setSaving(false);}
  };
  const issueRemark = async (event) => {
    event.preventDefault();
    if (!selected || saving) return;
    const text = violation.trim();
    if (!text) {
      setFormError('Опишите замечание или предписание');
      setFormNotice('');
      return;
    }
    setSaving(true);
    setFormError('');
    setFormNotice('');
    try {
      const response = await fetch(API + '/prescriptions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selected.id,
          projectName: selected.name,
          violation: text,
          priority,
          deadline,
          responsible,
          workJournalId: workJournalId || undefined,
          issuedBy: user?.name || '',
          issuedByRole: 'Стройконтроль',
          status: 'Открыто',
          photoUrl,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Не удалось выдать предписание');
      }
      setViolation('');
      setPhotoUrl('');
      setResponsible('');
      setWorkJournalId('');
      setFormNotice('Предписание выдано');
      if (typeof refreshRef.current === 'function') await refreshRef.current('project-prescriptions');
    } catch (error) {
      setFormError(error.message || 'Не удалось выдать предписание');
    } finally {
      setSaving(false);
    }
  };

  return (
    <RoleAppShell
      title="Стройконтроль"
      subtitle={user?.name || ''}
      items={CONSTRUCTION_CONTROL_MENU}
      activeId={section}
      onSelect={setSection}
      onLogout={handleLogout}
      user={user}
      API={API}
    >
      {pending>0 && <button style={btnO} onClick={()=>setSection('remarks')}>🔔 На проверке · {pending}</button>}
      {objects.length > 1 && (
        <label style={{ display: 'block', marginBottom: '12px' }}>
          Объект
          <select
            aria-label="Объект"
            value={selected ? String(selected.id) : ''}
            onChange={(event) => setProjectKey(event.target.value)}
            style={{ ...inp, display: 'block', width: '100%', marginTop: '6px' }}
          >
            {objects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </label>
      )}
      {!selected ? (
        <p role="status" style={{ ...card, padding: '16px' }}>Объекты не назначены. Обратитесь к руководителю компании.</p>
      ) : (
        <div>
          {objects.length === 1 && (
            <p style={{ ...card, padding: '12px 16px', marginTop: 0 }}>
              <b>{selected.name}</b>
              {selected.status ? <span>{' · ' + selected.status}</span> : null}
            </p>
          )}
          {section === 'photos' && <section aria-label="Фото объекта" style={{...card,padding:16}}>
            <h3>Фото объекта</h3>
            {!photos.length && <p>По этому объекту пока нет фотографий.</p>}
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(130px,1fr))',gap:12}}>
              {photos.map((url,index)=><button type="button" key={url} style={{...btnG,padding:0}}
                onClick={()=>setShowPhotoModal?.(openFile(url))}>
                <img src={openFile(url)} alt={'Фото объекта '+(index+1)} loading="lazy"
                  style={{width:'100%',height:140,objectFit:'cover',borderRadius:8}}/>
              </button>)}
            </div>
          </section>}
          {section === 'works' && (
            <section aria-label="Работы и акты" style={{ ...card, padding: '16px' }}>
              <h3 style={{ marginTop: 0, color: colors.text }}>Работы</h3>
              {works.length === 0 ? <p style={{ color: colors.textMuted }}>По этому объекту работ пока нет.</p> : works.slice(0, 30).map((entry) => (
                <article key={entry.id} style={{ padding: '8px 0', borderBottom: '1px solid ' + colors.border }}>
                  <b>{entry.description || 'Работа'}</b>
                  <p style={{ margin: '2px 0 0', color: colors.textSec, fontSize: '12px' }}>
                    {[entry.status, entry.masterName || entry.master_name, entry.confirmedAt || entry.date, measureText(fmtMeasure, entry.quantity, entry.unit)].filter(Boolean).join(' · ')}
                  </p>
                </article>
              ))}
              <h3 style={{ color: colors.text }}>Акты скрытых работ</h3>
              {acts.length === 0 ? <p style={{ color: colors.textMuted }}>Актов по объекту пока нет.</p> : acts.slice(0, 20).map((act) => (
                <article key={act.id} style={{ padding: '8px 0', borderBottom: '1px solid ' + colors.border }}>
                  <b>{[act.actNumber, act.workName].filter(Boolean).join(' · ') || 'Акт'}</b>
                  <p style={{ margin: '2px 0 0', color: colors.textSec, fontSize: '12px' }}>
                    {[measureText(fmtMeasure, act.quantity, act.unit), act.workDate || act.date].filter(Boolean).join(' · ')}
                  </p>
                </article>
              ))}
              <h3 style={{ color: colors.text }}>Акты осмотра</h3>
              {inspections.length === 0 ? <p style={{ color: colors.textMuted }}>Актов осмотра пока нет.</p> : inspections.slice(0, 20).map((act) => (
                <article key={act.id} style={{ padding: '8px 0', borderBottom: '1px solid ' + colors.border }}>
                  <b>{[act.actNumber, act.actType].filter(Boolean).join(' · ') || 'Осмотр'}</b>
                  <p style={{ margin: '2px 0 0', color: colors.textSec, fontSize: '12px' }}>{[act.description, act.date].filter(Boolean).join(' · ')}</p>
                </article>
              ))}
            </section>
          )}
          {section === 'remarks' && (
            <section aria-label="Предписания" style={{ ...card, padding: '16px' }}>
              <h3 style={{ marginTop: 0, color: colors.text }}>Выдать предписание</h3>
              <form onSubmit={issueRemark}>
                <label style={{ display: 'block' }}>
                  Замечание
                  <textarea
                    aria-label="Замечание"
                    value={violation}
                    onChange={(event) => setViolation(event.target.value)}
                    style={{ ...inp, display: 'block', width: '100%', minHeight: '80px', marginTop: '6px' }}
                  />
                </label>
                <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <label>
                    Важность
                    <select aria-label="Важность" value={priority} onChange={(event) => setPriority(event.target.value)} style={{ ...inp, display: 'block', width: '100%' }}>
                      <option value="Критичное">Критичное</option>
                      <option value="Важное">Важное</option>
                      <option value="Замечание">Замечание</option>
                    </select>
                  </label>
                  <label>
                    Срок
                    <input aria-label="Срок" type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} style={{ ...inp, display: 'block', width: '100%' }} />
                  </label>
                  <label>
                    Ответственный
                    <input aria-label="Ответственный" value={responsible} onChange={(event) => setResponsible(event.target.value)} style={{ ...inp, display: 'block', width: '100%' }} />
                  </label>
                  <label>
                    Работа
                    <select aria-label="Работа" value={workJournalId} onChange={(event) => setWorkJournalId(event.target.value)} style={{ ...inp, display: 'block', width: '100%' }}>
                      <option value="">Не связана</option>
                      {works.map((entry) => <option key={entry.id} value={entry.id}>{entry.description || ('Работа №' + entry.id)}</option>)}
                    </select>
                  </label>
                </div>
                {typeof appendPhotos === 'function' && (
                  <label style={{ ...btnG, display: 'inline-flex', marginTop: '8px' }}>
                    Прикрепить фото
                    <input
                      aria-label="Фото к предписанию"
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={async (event) => {
                        const files = event.target.files;
                        if (!files || files.length === 0) return;
                        const next = await appendPhotos(photoUrl, files, { projectName: selected.name, context: 'prescriptions' });
                        setPhotoUrl(next || '');
                        event.target.value = '';
                      }}
                    />
                  </label>
                )}
                {formError && <p role="alert" style={{ color: colors.danger }}>{formError}</p>}
                {formNotice && <p role="status" style={{ color: colors.success }}>{formNotice}</p>}
                <button type="submit" disabled={saving} style={{ ...btnO, marginTop: '12px' }}>
                  {saving ? 'Отправляем…' : 'Выдать предписание'}
                </button>
              </form>
              <h3 style={{ color: colors.text }}>Выданные предписания</h3>
              {remarks.length === 0 ? <p style={{ color: colors.textMuted }}>Предписаний по объекту пока нет.</p> : remarks.map((item) => (
                <article key={item.id} style={{ padding: '8px 0', borderBottom: '1px solid ' + colors.border }}>
                  <b>{item.violation || item.description || 'Предписание'}</b>
                  <button type="button" onClick={() => {
                    const html = '<h2>Предписание</h2><p>Объект: ' + (selected?.name || item.projectName || '') + '</p><p>' + (item.violation || item.description || '') + '</p><p>Срок: ' + (item.deadline || '—') + '</p><p>Статус: ' + (item.status || 'Открыто') + '</p>';
                    if (typeof doPrint === 'function') doPrint(html);
                  }} style={{ ...btnG, marginTop: '6px' }}>Распечатать</button>
                  <p style={{ margin: '2px 0 0', color: colors.textSec, fontSize: '12px' }}>
                    {[item.priority, item.status || 'Открыто', item.deadline ? 'до ' + item.deadline : '', item.responsible ? 'ответственный: ' + item.responsible : ''].filter(Boolean).join(' · ')}
                  </p>
                  {item.workJournalId && (() => {
                    const work = works.find(entry => Number(entry.id) === Number(item.workJournalId));
                    return work ? <p style={{ fontSize: '12px' }}>Работа: {work.description}{work.materialsUsed ? ' · материалы: ' + (Array.isArray(work.materialsUsed) ? work.materialsUsed.map(m => m.name).join(', ') : work.materialsUsed) : ''}</p> : <p>Работа №{item.workJournalId}</p>;
                  })()}
                  {item.fixNotes && <p>{item.fixNotes}</p>}
                  {item.photoUrl && typeof setShowPhotoModal === 'function' && (
                    <button type="button" onClick={() => setShowPhotoModal(openFile(String(item.photoUrl).split(',')[0]))}>
                      <img src={openFile(String(item.photoUrl).split(',')[0])} alt="Фото нарушения" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 6 }} />
                    </button>
                  )}
                  {item.fixPhotoUrl && <button onClick={()=>setShowPhotoModal?.(openFile(item.fixPhotoUrl))}>
                    <img src={openFile(item.fixPhotoUrl)} alt="Фото устранения" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 6 }} />
                  </button>}
                  {item.status==='На проверке' && <div>
                    <input aria-label="Комментарий к решению" placeholder="Причина возврата" value={comments[item.id]||''}
                      onChange={e=>setComments({...comments,[item.id]:e.target.value})}/>
                    <button disabled={saving} style={btnO} onClick={()=>review(item.id,'Закрыто')}>Принять</button>
                    <button disabled={saving} style={btnG} onClick={()=>review(item.id,'В работе')}>Вернуть</button>
                  </div>}
                </article>
              ))}
            </section>
          )}
          {section === 'documents' && (
            <section aria-label="Документы объекта" style={{ ...card, padding: '16px' }}>
              <h3 style={{ marginTop: 0, color: colors.text }}>Документы объекта</h3>
              {documents.some(doc=>doc.originalApprovalRequired || doc.scanUrl || doc.fileUrl) &&
                <ControlOriginals key={selected.id+':'+user.id} projectId={selected.id} docs={documents} />}
              {documents.length === 0 ? <p style={{ color: colors.textMuted }}>Документов по объекту пока нет.</p> : documents.map((doc) => {
                return (
                  <article key={doc.id} style={{ padding: '8px 0', borderBottom: '1px solid ' + colors.border }}>
                    <b>{[doc.docType || 'Документ', doc.number].filter(Boolean).join(' № ')}</b>
                    <p style={{ margin: '2px 0 0', color: colors.textSec, fontSize: '12px' }}>
                      {[doc.docDate, doc.signStatus || doc.status].filter(Boolean).join(' · ')}
                    </p>
                    {doc.originalApprovalRequired && <small>Для выдачи нужен запрос директору</small>}
                  </article>
                );
              })}
            </section>
          )}
        </div>
      )}
    </RoleAppShell>
  );
}
