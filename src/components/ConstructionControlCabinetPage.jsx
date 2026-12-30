import ControlOriginals from './ControlOriginals';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../api';
import { C as themeColors } from '../constants/uiTheme';
import ControlDay from './ControlDay';
import ControlWorkRecords from './ControlWorkRecords';
import { journalRowMatchesProject } from '../features/work-journal/journalProjectMatch';
import { qualityJournalOwnerId } from '../utils/projectObjectLinksUtils';
import { assignedProjectsForUser, visibleProjectsForUser } from '../utils/accessUtils';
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

const activeInspector = member => member?.role === 'стройконтроль'
  && member.active !== false && member.companyActive !== false && !member.readOnly;

function controlProjects(projects, user, context, loaded) {
  if (!context) return { objects: visibleProjectsForUser(projects, user) };
  const member = context.selectedCompany;
  const companyId = qualityJournalOwnerId(context, 'selectedCompanyId');
  if (context.loading) return { objects: [], loading: true };
  if (context.error || context.readOnly || context.mode !== 'company' || !companyId || !activeInspector(member)
      || qualityJournalOwnerId(member, 'companyId', 'company_id') !== companyId) {
    return { objects: [], needsCompany: true };
  }
  if (loaded === false) return { objects: [], loading: true };

  // Match the selected membership, not the account's previous company.
  // Original numeric tokens refer to IDs even after a project is renamed.
  const raw = member.assignedProjectTokens ?? member.assignedProjects;
  const tokens = Array.isArray(raw) ? raw.map(value => String(value ?? '').trim()).filter(Boolean) : [];
  if (!tokens.length && member.isDefault && companyId === positiveId(user?.companyId ?? user?.company_id)) {
    const legacy = String(user?.projectName || user?.project_name || '').trim();
    if (legacy) tokens.push(legacy);
  }
  if (!tokens.length && companyId === qualityJournalOwnerId(user, 'companyId', 'company_id')
      && assignedProjectsForUser(user).length) {
    return { objects: [], mismatch: true };
  }
  const ids = new Set(tokens.filter(value => /^[1-9][0-9]*$/.test(value)));
  const names = new Set(tokens.filter(value => !ids.has(value)));
  const objects = (projects || []).filter(row => qualityJournalOwnerId(row, 'companyId', 'company_id') === companyId
    && qualityJournalOwnerId(row, 'id', 'projectId', 'project_id') && row.id && (ids.has(String(row.id)) || names.has(String(row.name || '').trim())));
  return { objects, assigned: tokens.length > 0 };
}

function EmptyControlProjects({ state, companyContext, refreshData, card, btnG }) {
  const [busy, setBusy] = useState(false);
  const reloadCompany = state.needsCompany || state.mismatch;
  const retry = reloadCompany ? companyContext?.refresh : refreshData;
  const choose = state.needsCompany && !companyContext.error && typeof companyContext.setSelectedCompanyId === 'function'
    ? (companyContext.companies || []).filter(activeInspector) : [];
  const message = state.loading ? 'Загружаем объекты…'
    : state.needsCompany ? (choose.length ? 'Выберите компанию для стройконтроля.' : 'Не удалось подтвердить доступ к компании.')
    : state.mismatch ? 'В профиле есть объекты, но компания не подтвердила назначения. Обновите данные компании.'
    : state.assigned ? 'Назначенные объекты не загрузились. Обновите список.'
    : 'Объекты не назначены. Обратитесь к руководителю компании.';
  const reload = async () => {
    setBusy(true);
    try {
      if (reloadCompany) await retry();
      else await retry('projects');
    } catch {
      // Keep the empty state and allow another attempt.
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ ...card, padding: 16 }}>
      <p role="status">{message}</p>
      {choose.length > 0 && choose.map(item => (
        <button key={item.companyId} style={{ ...btnG, minHeight: 44, maxWidth: '100%', overflowWrap: 'anywhere' }} type="button" onClick={() => companyContext.setSelectedCompanyId(item.companyId)}>
          {item.companyName || 'Компания №' + item.companyId}
        </button>
      ))}
      {!state.loading && !choose.length && (state.assigned || reloadCompany) && typeof retry === 'function' && (
        <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={busy} onClick={reload}>
          {busy ? 'Обновляем…' : reloadCompany ? 'Обновить компании' : 'Обновить объекты'}
        </button>
      )}
    </div>
  );
}

export default function ConstructionControlCabinetPage(props) {
  const {projects, user, refreshData, companyContext, initialDataLoaded} = props;
  const state = useMemo(
    () => controlProjects(projects, user, companyContext, initialDataLoaded),
    [projects, user, companyContext, initialDataLoaded],
  );
  const { objects } = state;
  const [projectKey, setProjectKey] = useState('');
  const selected = objects.find((project) => String(project.id) === projectKey) || objects[0] || null;
  const [section, setSection] = useState('works');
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

  const scope = [user?.id, selected?.companyId ?? selected?.company_id, selected?.id].join(':');
  return <ObjectControl key={scope} {...props} objects={objects} selected={selected} projectState={state}
    section={section} setSection={setSection} setProjectKey={setProjectKey}/>;
}

function ObjectControl({
  objects, selected, section, setSection, setProjectKey, projectState, companyContext,
  user,
  handleLogout,
  C,
  card = {},
  btnO = {},
  btnG = {},
  inp = {},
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
  const [violation, setViolation] = useState('');
  const [priority, setPriority] = useState('Замечание');
  const [deadline, setDeadline] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [responsible, setResponsible] = useState('');
  const [workJournalId, setWorkJournalId] = useState('');
  const [formError, setFormError] = useState('');
  const [formNotice, setFormNotice] = useState('');
  const [saving, setSaving] = useState(false);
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
      await refreshData?.('project-prescriptions');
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
      if (typeof refreshData === 'function') await refreshData('project-prescriptions');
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
      navigation={<ControlDay objects={objects} selected={selected} onProject={setProjectKey}
        section={section} onSection={setSection} pending={pending} saving={saving}
        draft={Boolean(violation || photoUrl || responsible || deadline || workJournalId || priority !== 'Замечание')}
        counts={{works:works.length + acts.length + inspections.length, photos:photos.length,
          remarks:remarks.length, documents:documents.length}}/>}
      onLogout={handleLogout}
      user={user}
      API={API}
    >
      {!selected ? (
        <EmptyControlProjects state={projectState} companyContext={companyContext} refreshData={refreshData} card={card} btnG={btnG}/>
      ) : (
        <div>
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
              <ControlWorkRecords works={works} acts={acts} inspections={inspections} fmtMeasure={fmtMeasure}/>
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
