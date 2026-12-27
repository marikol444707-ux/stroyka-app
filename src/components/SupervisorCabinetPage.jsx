import '../styles/cabinetFieldFocus.css';
import { businessDate, useCompanyZone, companyStamp } from '../utils/moscowTime';
import './supervisorDay.css';
import SubmitButton from './common/SubmitButton';
import React from 'react';
import { projectProgressReading } from '../utils/projectEconomyUtils';
import HiddenActInternalReview from './HiddenActInternalReview';
import { journalRowMatchesProject } from '../features/work-journal/journalProjectMatch';
import { selectRegulatoryRecords, saveRegulatoryRecord } from '../utils/regulatoryRecordScope';
import WorkJournalPhotos from './WorkJournalPhotos';
import { API } from '../api';
import ProjectHiddenWorksActSignatureModal from './ProjectHiddenWorksActSignatureModal';
import PreviewModal from './PreviewModal';
import ImagePreviewModal from './ImagePreviewModal';
import { Search, Eye, Check, Plus, Upload, ChevronRight, ClipboardCheck, Files, BookOpen, HardHat, Boxes, ListChecks } from 'lucide-react';
import { createSupervisorActForm } from '../features/documents/projectDocumentInitialForms';
import { confirmedQualityJournalRows, qualityJournalOwnerId } from '../utils/projectObjectLinksUtils';
import { qualityJournalScopeKey } from '../utils/qualityJournalScope';
import { AccountAccessButton } from '../features/account/AccountProfileModal';

const SUPERVISOR_WORK_LINKS = [
  ['АОСР', 'supervisor-acts', Files],
  ['Акты осмотра', 'supervisor-inspections', ClipboardCheck],
  ['Предписания', 'supervisor-remarks-list', ListChecks],
  ['Новое предписание', 'supervisor-remarks', Plus],
  ['Работы', 'supervisor-works', HardHat],
  ['Журнал работ', 'supervisor-journal', BookOpen],
  ['Входной контроль', 'supervisor-materials', Boxes],
];

function belongsToProject(row, project, projects) {
  if (!project || !row) return false;
  const companyId = qualityJournalOwnerId(row, 'companyId', 'company_id');
  if ((row.companyId != null || row.company_id != null)
      && companyId !== qualityJournalOwnerId(project, 'companyId', 'company_id')) return false;
  if (row.projectId != null || row.project_id != null) {
    return qualityJournalOwnerId(row, 'projectId', 'project_id') === qualityJournalOwnerId(project, 'id');
  }
  // Legacy records can use a name only when it resolves to one object.
  return journalRowMatchesProject({...row, project:row.projectName || row.project}, project, projects);
}

function openWorkSection(id) {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView?.({ block: 'start' });
  target.focus({ preventScroll: true });
}

export default function SupervisorCabinetPage(props) {
  const businessZone = useCompanyZone();
  const [reviewNotes, setReviewNotes] = React.useState({});
  const reviewPrescription = async (id, status) => {
    const comment = (reviewNotes[id] || '').trim();
    if (status === 'В работе' && !comment) return alert('Укажите причину возврата');
    try {
      const response = await fetch(API + '/prescriptions/' + id, {
        method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({status, comment}),
      });
      if (!response.ok) throw new Error((await response.json()).detail || 'Не удалось сохранить решение');
      await props.refreshData('project-prescriptions');
      setReviewNotes(prev => ({...prev, [id]: ''}));
    } catch (error) { alert(error.message); }
  };
  const {
    user,
    companyContext,
    qualityJournalLoadState,
    projects,
    handleLogout,
    C,
    card,
    btnG,
    btnB: secondary,
    btnO: primary,
    inp,
    listSearch,
    setListSearch,
    matchSearch,
    projectPlanDone,

    showPreview,
    buildSupervisorMonthlyReport,
    computeNotifications,
    workJournal,
    fmtMeasure,
    setShowPhotoModal,
    fileSrc,
    checklists,
    prescriptionsList,
    buildPrescriptionContent,
    prescriptionPhoto,
    setPrescriptionPhoto,
    appendPhotos,
    refreshData,
    showForm,
    setShowForm,
    newSupervisorAct,
    setNewSupervisorAct,
    supervisorActPhoto,
    setSupervisorActPhoto,
    supervisorActs,
    materialInspections,
    hiddenActs,
    editingAct,
    setEditingAct,
    setHiddenActs,
    showPhotoModal,
    previewContent,
    previewTitle,
    setPreviewContent,
    doPrint,
  } = props;

  const btnO = {...primary, background:'#006b51', color:'#fff', minHeight:44};
  const btnB = {...secondary, background:'var(--c-info-light)', color:'var(--c-info)', border:'1px solid var(--c-info-border)', minHeight:44};
  const assignedProjectId = qualityJournalOwnerId(user, 'projectId', 'project_id');
  const selectedCompanyId = qualityJournalOwnerId(companyContext, 'selectedCompanyId');
  const assignedProjects = qualityJournalScopeKey(companyContext, user) && assignedProjectId !== null
    ? (projects || []).filter(project =>
      qualityJournalOwnerId(project, 'id', 'projectId', 'project_id') === assignedProjectId
      && qualityJournalOwnerId(project, 'companyId', 'company_id') === selectedCompanyId)
    : [];
  const myProject = assignedProjects.length === 1 ? assignedProjects[0] : null;
  const matches = row => belongsToProject(row, myProject, projects);
  const assignedActs = (hiddenActs || []).filter(matches);
  const assignedRemarks = (prescriptionsList || []).filter(matches);
  const assignedChecks = (checklists || []).filter(matches);
  const journal = (workJournal || []).filter(matches);
  const inspections = selectRegulatoryRecords(supervisorActs, myProject);
  const counts = {
    'supervisor-acts':assignedActs.length,
    'supervisor-inspections':inspections.length,
    'supervisor-remarks-list':assignedRemarks.length,
  };
  const progress = myProject && projectProgressReading(myProject, projectPlanDone);

  return (
    <div className="safe-page supervisor-cabinet cabinet-field-focus" style={{ minHeight: '100vh', backgroundColor: C.bg, '--safe-pad-top': '20px', '--safe-pad-x': '20px', '--safe-pad-bottom': '20px' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap:'wrap', gap:10, overflowWrap:'anywhere', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <ClipboardCheck size={26} aria-hidden="true"/>
            <div>
              <b style={{ color: C.text, fontSize: '18px', display: 'block' }}>Технический надзор</b>
              <p style={{ color: C.textSec, margin: 0, fontSize: '13px' }}>{user.name}</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <AccountAccessButton API={API} user={user} onDeleted={handleLogout} C={C} btnG={btnG} />
            <button type="button" onClick={() => handleLogout()} style={{ ...btnG, fontSize: '12px' }}>
              Выйти
            </button>
          </div>
        </div>
        <section className="supervisor-day" aria-label="Освидетельствование">
          <h2>Освидетельствование</h2>
          {myProject && <p>На повторной проверке — {assignedRemarks.filter(row=>row.status === 'На проверке').length}</p>}
          <nav id="supervisor-menu" tabIndex={-1} aria-label="Меню">
            {SUPERVISOR_WORK_LINKS.map(([label,id,Icon]) => (
              <button key={id} type="button" disabled={!myProject} aria-controls={myProject ? id : undefined}
                aria-label={label} onClick={() => openWorkSection(id)}>
                <Icon aria-hidden="true" size={20}/>
                {myProject && counts[id] != null && <strong>{counts[id]}</strong>}
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </section>

        {!myProject ? (
          <div style={{ ...card, padding: '40px', textAlign: 'center' }}>
            <p role="alert" style={{ color: C.textMuted }}>Объект не подтвержден для выбранной компании. Обратитесь к подрядчику.</p>
          </div>
        ) : (
          <div>
            <div
              id="supervisor-works"
              tabIndex={-1}
              style={{
                ...card,
                padding: '16px',
                marginBottom: '16px',
                backgroundColor: C.accentLight,
                border: `1.5px solid ${C.accentBorder}`,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div>
                  <b style={{ color: C.text, fontSize: '16px' }}>{myProject.name}</b>
                  <p style={{ color: C.textSec, margin: '4px 0 0', fontSize: '13px' }}>
                    {'Статус: ' + myProject.status}
                    {progress.percent !== null && ' · Выполнено ' + progress.percent + '%'}
                    {' · ' + progress.label}

                  </p>
                </div>
                <button
                  onClick={() => {
                    const today = new Date();
                    const monthAgo = new Date(today.getTime() - 30 * 24 * 3600 * 1000);
                    showPreview(
                      buildSupervisorMonthlyReport(
                        myProject,
                        monthAgo.toISOString().split('T')[0],
                        today.toISOString().split('T')[0]
                      ),
                      'Месячный отчёт технадзора'
                    );
                  }}
                  style={btnB}
                >
                  <Eye size={14} />
                  📊 Месячный отчёт
                </button>
              </div>
            </div>

            {(() => {
              const notifs = computeNotifications();
              if (notifs.length === 0) return null;
              return (
                <div style={{ marginBottom: '16px' }}>
                  {notifs.slice(0, 5).map((notification, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: '10px 12px',
                        backgroundColor: 'rgba(251,191,36,0.12)',
                        border: `1.5px solid ${notification.color}`,
                        borderRadius: '10px',
                        marginBottom: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                      }}
                    >
                      <span style={{ fontSize: '18px' }}>{notification.icon}</span>
                      <div>
                        <b style={{ fontSize: '12px', color: C.text, display: 'block' }}>{notification.title}</b>
                        <span style={{ fontSize: '11px', color: C.textSec }}>{notification.text}</span>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}

            {(() => {
              const confirmedJournal = journal.filter(
                (entry) => entry.status === 'Подтверждено'
              );
              const last30 = confirmedJournal.filter((entry) => {
                const date = new Date(entry.confirmedAt || entry.date || 0);
                return Date.now() - date.getTime() < 30 * 24 * 3600 * 1000;
              });
              if (confirmedJournal.length === 0) return null;
              const today = businessDate(new Date(), businessZone);
              const todayList = confirmedJournal.filter(
                (entry) => businessDate(entry.confirmedAt || entry.date, businessZone) === today
              );
              return (
                <div style={{ ...card, padding: '16px', marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                    <b style={{ color: C.text, fontSize: '14px' }}>👷 Принятые работы (последние 30 дней)</b>
                    <span
                      style={{
                        padding: '3px 10px',
                        borderRadius: '10px',
                        backgroundColor: C.successLight,
                        color: C.success,
                        fontSize: '12px',
                        fontWeight: '700',
                      }}
                    >
                      {last30.length + ' шт'}
                    </span>
                  </div>
                  {todayList.length > 0 && (
                    <div
                      style={{
                        padding: '8px 10px',
                        marginBottom: '10px',
                        borderRadius: '8px',
                        backgroundColor: C.infoLight,
                        border: `1.5px solid ${C.infoBorder}`,
                      }}
                    >
                      <b style={{ color: C.info, fontSize: '12px' }}>📅 Сегодня принято: {todayList.length} раб.</b>
                    </div>
                  )}
                  <div style={{ position: 'relative', marginBottom: '8px' }}>
                    <Search
                      size={13}
                      style={{
                        position: 'absolute',
                        left: '10px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: C.textMuted,
                      }}
                    />
                    <input
                      placeholder="🔍 Поиск работы или мастера"
                      value={listSearch}
                      onChange={(e) => setListSearch(e.target.value)}
                      style={{ ...inp, marginBottom: 0, paddingLeft: '30px', fontSize: '12px', padding: '6px 8px 6px 30px' }}
                    />
                  </div>
                  <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
                    {last30
                      .filter((entry) => matchSearch(listSearch, entry.description, entry.masterName || entry.master_name))
                      .slice(0, 30)
                      .map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            padding: '8px 0',
                            borderBottom: `1px solid ${C.border}`,
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: '8px',
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <b style={{ fontSize: '12px', color: C.text, display: 'block' }}>{entry.description}</b>
                            <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>
                              {(entry.masterName || entry.master_name || '—') + ' · ' + (companyStamp(entry.confirmedAt || entry.date, businessZone))}
                            </p>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <b style={{ fontSize: '12px', color: C.text }}>{fmtMeasure(entry.quantity, entry.unit)}</b>
                            <WorkJournalPhotos urls={entry.photoUrl} fileSrc={fileSrc} onOpen={setShowPhotoModal}/>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              );
            })()}

            <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <div style={{ ...card, padding: '16px' }}>
                <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '10px' }}>📋 Чек-листы</b>
                {assignedChecks
                  .map((checklist) => (
                    <div key={checklist.id} style={{ padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
                      <b style={{ fontSize: '12px', color: C.text }}>{checklist.name}</b>
                      <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>{checklist.status}</p>
                    </div>
                  ))}
                {assignedChecks.length === 0 && (
                  <p style={{ color: C.textMuted, fontSize: '12px' }}>Нет чек-листов</p>
                )}
              </div>
              <div id="supervisor-remarks-list" tabIndex={-1} style={{ ...card, padding: '16px' }}>
                <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '10px' }}>⚠️ Предписания</b>
                {assignedRemarks
                  .map((prescription) => (
                    <div key={prescription.id} style={{ padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
                        <div style={{ flex: 1 }}>
                          <b style={{ fontSize: '12px', color: C.danger }}>
                            {prescription.violation || prescription.description || '(описание не указано)'}
                          </b>
                          <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>
                            {(prescription.priority ? `${prescription.priority} · ` : '') +
                              ((prescription.status || 'Открыто') === 'Открыто' && prescription.deadline &&
                               String(prescription.deadline).slice(0,10)<new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'})
                                ? 'Просрочено' : prescription.status || 'Открыто') +
                              (prescription.deadline ? ` · до ${prescription.deadline}` : '') +
                              (prescription.responsible ? ` · ${prescription.responsible}` : '')}
                          </p>
                          {prescription.workJournalId && (() => {
                            const work = journal.find(entry => Number(entry.id) === Number(prescription.workJournalId));
                            if (!work) return <p style={{ fontSize: '11px' }}>Работа №{prescription.workJournalId}</p>;
                            const materials = Array.isArray(work.materialsUsed) ? work.materialsUsed : [];
                            return (
                              <p style={{ fontSize: '11px' }}>
                                Работа: {work.description || work.id}
                                {materials.length ? ' · материалы: ' + materials.map(item => item.name || item.materialName).filter(Boolean).join(', ') : ''}
                              </p>
                            );
                          })()}
                        </div>
                        <button aria-label="Распечатать предписание"
                          onClick={() => showPreview(buildPrescriptionContent(prescription), 'Предписание')}
                          style={{ ...btnB, padding: '4px 8px', fontSize: '11px' }}
                          title="Распечатать предписание"
                        >
                          🖨️
                        </button>
                      </div>
                      {prescription.fixNotes && <p>Устранение · {prescription.fixNotes}</p>}
                      {prescription.status === 'На проверке' && <div>
                        <textarea aria-label="Комментарий к устранению" placeholder="Причина возврата или комментарий" maxLength={2000}
                          value={reviewNotes[prescription.id] || ''} style={inp}
                          onChange={e => setReviewNotes({...reviewNotes, [prescription.id]: e.target.value})}/>
                        <SubmitButton style={btnB} onClick={() => reviewPrescription(prescription.id, 'Закрыто')}>Принять</SubmitButton>
                        <SubmitButton style={btnG} onClick={() => reviewPrescription(prescription.id, 'В работе')}>Вернуть</SubmitButton>
                      </div>}
                      {prescription.photoUrl && (
                        <img
                          src={fileSrc(prescription.photoUrl)}
                          alt=""
                          onClick={() => setShowPhotoModal(fileSrc(prescription.photoUrl))}
                          style={{
                            width: '48px',
                            height: '48px',
                            borderRadius: '6px',
                            objectFit: 'cover',
                            cursor: 'pointer',
                            marginTop: '4px',
                          }}
                        />
                      )}
                    </div>
                  ))}
                {assignedRemarks.length === 0 && (
                  <p style={{ color: C.textMuted, fontSize: '12px' }}>Предписаний нет</p>
                )}
              </div>
            </div>

            <div id="supervisor-remarks" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>⚠️ Выдать предписание</b>
              <textarea id="pres_desc_tn" aria-label="Описание нарушения" aria-required="true" placeholder="Описание нарушения *" style={{ ...inp, height: '80px' }} />
              <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <label style={{ minWidth: 0, fontSize: '13px', color: C.text }}>
                  Приоритет
                  <select id="pres_priority_tn" style={{ ...inp, margin: '4px 0 0' }}>
                    <option value="Критичное">🔴 Критичное</option>
                    <option value="Важное">🟡 Важное</option>
                    <option value="Замечание">🟢 Замечание</option>
                  </select>
                </label>
                <label style={{ minWidth: 0, fontSize: '13px', color: C.text }}>
                  Срок устранения
                  <input
                    type="date"
                    id="pres_date_tn"
                    style={{ ...inp, margin: '4px 0 0' }}
                    defaultValue={businessDate(new Date(), businessZone)}
                  />
                </label>
              </div>
              <select id="pres_work_tn" aria-label="Работа по замечанию" style={{ ...inp, marginTop: '8px' }}>
                <option value="">Работа не связана</option>
                {journal.map(entry => (
                  <option key={entry.id} value={entry.id}>{entry.description || ('Работа №' + entry.id)}</option>
                ))}
              </select>
              <div style={{ marginTop: '10px' }}>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ ...btnB, padding: '8px 12px', fontSize: '12px', cursor: 'pointer' }}>
                    <Upload size={12} />
                    📷 Прикрепить фото (можно несколько)
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          const csv = await appendPhotos(prescriptionPhoto, e.target.files, {
                            projectName: myProject.name,
                            context: 'prescriptions',
                          });
                          setPrescriptionPhoto(csv);
                          e.target.value = '';
                        }
                      }}
                    />
                  </label>
                  {(prescriptionPhoto || '').split(',').filter(Boolean).length > 0 && (
                    <span style={{ fontSize: '11px', color: C.success, fontWeight: '600' }}>
                      📷 {(prescriptionPhoto || '').split(',').filter(Boolean).length} фото
                    </span>
                  )}
                </div>
                {(() => {
                  const urls = (prescriptionPhoto || '').split(',').filter(Boolean);
                  if (urls.length === 0) return null;
                  return (
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      {urls.map((url, idx) => (
                        <div key={idx} style={{ position: 'relative' }}>
                          <img
                            src={fileSrc(url)}
                            alt=""
                            onClick={() => setShowPhotoModal(fileSrc(url))}
                            style={{
                              width: '60px',
                              height: '60px',
                              objectFit: 'cover',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              border: `1px solid ${C.border}`,
                            }}
                          />
                          <button aria-label="Убрать из списка" title="Убрать из списка"
                            type="button"
                            onClick={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                              setPrescriptionPhoto(urls.filter((_, innerIdx) => innerIdx !== idx).join(','));
                            }}
                            style={{
                              position: 'absolute',
                              top: '-4px',
                              right: '-4px',
                              background: 'rgba(220,38,38,0.9)',
                              color: 'white',
                              border: 'none',
                              borderRadius: '50%',
                              width: '18px',
                              height: '18px',
                              cursor: 'pointer',
                              fontSize: '10px',
                              lineHeight: '1',
                              padding: 0,
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
              <button
                onClick={async () => {
                  const description = document.getElementById('pres_desc_tn').value;
                  if (!description) {
                    alert('Введите описание');
                    return;
                  }
                  const priority = document.getElementById('pres_priority_tn').value;
                  const deadline = document.getElementById('pres_date_tn').value;
                  const response = await fetch(`${API}/prescriptions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      projectId: myProject.id,
                      projectName: myProject.name,
                      violation: description,
                      priority,
                      deadline,
                      workJournalId: document.getElementById('pres_work_tn')?.value || undefined,
                      issuedBy: user.name,
                      issuedByRole: 'Технадзор',
                      status: 'Открыто',
                      photoUrl: prescriptionPhoto,
                    }),
                  });
                  if (!response.ok) {
                    alert('Не удалось выдать предписание');
                    return;
                  }
                  await refreshData('project-prescriptions');
                  document.getElementById('pres_desc_tn').value = '';
                  setPrescriptionPhoto('');
                  alert('Предписание выдано!');
                }}
                style={{ ...btnO, marginTop: '12px' }}
              >
                <Plus size={14} />
                Выдать предписание
              </button>
            </div>

            <div id="supervisor-acts" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>
                🔒 Акты освидетельствования скрытых работ (АОСР)
              </b>
              {(() => {
                const acts = assignedActs;
                if (acts.length === 0) {
                  return (
                    <p style={{ color: C.textMuted, fontSize: '12px' }}>
                      АОСР пока нет — появятся когда мастер закроет позиции 🔒 в смете объекта.
                    </p>
                  );
                }
                return (
                  <div>
                    {acts.map((act) => (
                      <div
                        key={act.id}
                        onClick={() => setEditingAct(act)}
                        style={{
                          padding: '10px 12px',
                          backgroundColor: C.bg,
                          borderRadius: '8px',
                          marginBottom: '6px',
                          border: `1.5px solid ${C.border}`,
                          cursor: 'pointer',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '8px',
                        }}
                      >
                        <div style={{ flex: 1, overflow: 'hidden' }}>
                          <b style={{ fontSize: '12px', color: C.text }}>{`${act.actNumber} · ${act.workName}`}</b>
                          <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>
                            {(act.quantity || 0) + ' ' + (act.unit || '') + ' · ' + (act.workDate || '')}
                          </p>
                          <HiddenActInternalReview key={act.internalReview?.version} act={act} C={C}
                            userRole={user.role} setHiddenActs={setHiddenActs} />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          {act.signedSupervisor && !(act.internalReview && act.internalReview.changed) ? (
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: '10px',
                                fontSize: '10px',
                                fontWeight: '600',
                                backgroundColor: C.successLight,
                                color: C.success,
                              }}
                            >
                              ✅ Я подписал
                            </span>
                          ) : act.internalReview && (act.internalReview.changed || !act.internalReview.complete) ? (
                            <span style={{ padding: '2px 8px', borderRadius: '10px', fontSize: '10px', fontWeight: '600', backgroundColor: C.warningLight, color: C.warning }}>
                              {act.internalReview.changed ? 'Нужна проверка текущей редакции' : '⏳ Ждёт решения по текущей редакции'}
                            </span>
                          ) : act.internalReview && !act.internalReview.complete ? null : (
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: '10px',
                                fontSize: '10px',
                                fontWeight: '600',
                                backgroundColor: C.warningLight,
                                color: C.warning,
                              }}
                            >
                              ⏳ Ждёт моей подписи
                            </span>
                          )}
                          <ChevronRight size={14} color={C.textMuted} />
                        </div>
                      </div>
                    ))}
                    <p style={{ fontSize: '11px', color: C.textMuted, marginTop: '8px' }}>
                      Клик по строке → откроется карточка акта. В поле «Технадзор» впиши свои ФИО и дату, сохрани —
                      подпись зафиксируется.
                    </p>
                  </div>
                );
              })()}
            </div>

            <div id="supervisor-inspections" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                <b style={{ color: C.text, fontSize: '14px' }}>📝 Мои акты осмотра / обследования</b>
                <button type="button" aria-expanded={showForm === 'svact'} onClick={() => setShowForm(showForm === 'svact' ? false : 'svact')} style={{ ...btnO, minHeight: 40, padding: '8px 12px', fontSize: '13px' }}>
                  {showForm === 'svact' ? 'Скрыть форму' : <><Plus size={14} /> Новый акт</>}
                </button>
              </div>
              {showForm === 'svact' && (
                <div
                  style={{
                    padding: '12px',
                    backgroundColor: C.bg,
                    borderRadius: '8px',
                    marginBottom: '10px',
                    border: `1.5px solid ${C.border}`,
                  }}
                >
                  <select
                    value={newSupervisorAct.actType}
                    onChange={(e) => setNewSupervisorAct({ ...newSupervisorAct, actType: e.target.value })}
                    style={{ ...inp, marginBottom: '8px' }}
                  >
                    <option>Осмотр</option>
                    <option>Обследование</option>
                    <option>Акт промежуточной приёмки</option>
                    <option>Акт по результатам контроля</option>
                  </select>
                  <textarea
                    placeholder="Предмет осмотра (что проверяли)"
                    value={newSupervisorAct.description}
                    onChange={(e) => setNewSupervisorAct({ ...newSupervisorAct, description: e.target.value })}
                    style={{ ...inp, minHeight: '60px', marginBottom: '8px' }}
                  />
                  <textarea
                    placeholder="Результат / что обнаружили"
                    value={newSupervisorAct.findings}
                    onChange={(e) => setNewSupervisorAct({ ...newSupervisorAct, findings: e.target.value })}
                    style={{ ...inp, minHeight: '60px', marginBottom: '8px' }}
                  />
                  <textarea
                    placeholder="Рекомендации / требования"
                    value={newSupervisorAct.recommendations}
                    onChange={(e) => setNewSupervisorAct({ ...newSupervisorAct, recommendations: e.target.value })}
                    style={{ ...inp, minHeight: '50px', marginBottom: '8px' }}
                  />
                  <select aria-label="Исходная работа" value={newSupervisorAct.workJournalId || ''} onChange={(e) => setNewSupervisorAct({ ...newSupervisorAct, workJournalId: e.target.value })} style={{ ...inp, marginBottom: '8px' }}>
                    <option value="">Исходная работа не выбрана</option>
                    {journal.map(entry => (
                      <option key={entry.id} value={entry.id}>{entry.description || ('Работа №' + entry.id)}</option>
                    ))}
                  </select>
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                    <input
                      type="date"
                      value={newSupervisorAct.date}
                      onChange={(e) => setNewSupervisorAct({ ...newSupervisorAct, date: e.target.value })}
                      style={{ ...inp, marginBottom: 0, flex: 1 }}
                    />
                    <label style={{ ...btnB, padding: '8px 12px', fontSize: '12px', cursor: 'pointer' }}>
                      <Upload size={12} />
                      📷 Фото (можно несколько)
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        style={{ display: 'none' }}
                        onChange={async (e) => {
                          if (e.target.files && e.target.files.length > 0) {
                            const csv = await appendPhotos(supervisorActPhoto, e.target.files, {
                              projectId: myProject.id,
                              projectName: myProject.name,
                              context: 'supervisor-acts',
                            });
                            setSupervisorActPhoto(csv);
                            e.target.value = '';
                          }
                        }}
                      />
                    </label>
                    {(supervisorActPhoto || '').split(',').filter(Boolean).length > 0 && (
                      <span style={{ fontSize: '11px', color: C.success, fontWeight: '600' }}>
                        {(supervisorActPhoto || '').split(',').filter(Boolean).length}
                      </span>
                    )}
                  </div>
                  {(() => {
                    const urls = (supervisorActPhoto || '').split(',').filter(Boolean);
                    if (urls.length === 0) return null;
                    return (
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '8px' }}>
                        {urls.map((url, idx) => (
                          <div key={idx} style={{ position: 'relative' }}>
                            <img
                              src={fileSrc(url)}
                              alt=""
                              onClick={() => setShowPhotoModal(fileSrc(url))}
                              style={{
                                width: '60px',
                                height: '60px',
                                objectFit: 'cover',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                border: `1px solid ${C.border}`,
                              }}
                            />
                            <button aria-label="Убрать из списка" title="Убрать из списка"
                              type="button"
                              onClick={(ev) => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                setSupervisorActPhoto(urls.filter((_, innerIdx) => innerIdx !== idx).join(','));
                              }}
                              style={{
                                position: 'absolute',
                                top: '-4px',
                                right: '-4px',
                                background: 'rgba(220,38,38,0.9)',
                                color: 'white',
                                border: 'none',
                                borderRadius: '50%',
                                width: '18px',
                                height: '18px',
                                cursor: 'pointer',
                                fontSize: '10px',
                                lineHeight: '1',
                                padding: 0,
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                  <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
                    <SubmitButton
                      onClick={async () => {
                        if (!newSupervisorAct.description) {
                          alert('Опишите предмет осмотра');
                          return;
                        }
                        const saved = await saveRegulatoryRecord(`${API}/supervisor-acts`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            projectId: myProject.id,
                            projectName: myProject.name,
                            actType: newSupervisorAct.actType,
                            description: newSupervisorAct.description,
                            findings: newSupervisorAct.findings,
                            recommendations: newSupervisorAct.recommendations,
                            issuedBy: user.name,
                            issuedByRole: 'Технадзор',
                            photoUrl: supervisorActPhoto,
                            date: newSupervisorAct.date || businessDate(new Date(), businessZone),
                            workJournalId: newSupervisorAct.workJournalId || undefined,
                          }),
                        });
                        if (!saved) return;
                        await refreshData();
                        setNewSupervisorAct(createSupervisorActForm());
                        setSupervisorActPhoto('');
                        setShowForm(false);
                        alert('Акт сохранён');
                      }}
                      style={btnO}
                    >
                      <Check size={14} />
                      Сохранить
                    </SubmitButton>
                    <button
                      onClick={() => {
                        setShowForm(false);
                        setNewSupervisorAct(createSupervisorActForm());
                        setSupervisorActPhoto('');
                      }}
                      style={btnG}
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              )}
              {(() => {
                const acts = inspections;
                if (acts.length === 0) {
                  return (
                    <p style={{ color: C.textMuted, fontSize: '12px' }}>
                      Актов осмотра пока нет. Нажми «Новый акт» чтобы зафиксировать обследование.
                    </p>
                  );
                }
                return acts.slice(0, 10).map((act) => (
                  <div
                    key={act.id}
                    style={{
                      padding: '10px',
                      backgroundColor: C.bg,
                      borderRadius: '8px',
                      marginBottom: '6px',
                      border: `1.5px solid ${C.border}`,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div style={{ flex: 1 }}>
                        <b style={{ fontSize: '12px', color: C.text }}>{`${act.actNumber} · ${act.actType}`}</b>
                        <p style={{ color: C.textSec, margin: '4px 0 0', fontSize: '11px' }}>{act.description}</p>
                        {act.workJournalId ? <p style={{ fontSize: '11px' }}>Исходная работа №{act.workJournalId}</p> : null}
                        <p style={{ fontSize: '11px' }}>
                          {act.reviewCurrent
                            ? ('Решение по текущей редакции: ' + (act.reviewDecision === 'accepted' ? 'принято' : act.reviewDecision === 'returned' ? 'возвращено' : 'ещё нет'))
                            : 'Старое решение не относится к текущей редакции'}
                        </p>
                        {user.role === 'технадзор' && (
                          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                            <button type="button" style={btnB} onClick={async () => {
                              const saved = await saveRegulatoryRecord(`${API}/supervisor-acts/` + act.id, {
                                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ reviewDecision: 'accepted', contentRevision: act.contentRevision }),
                              });
                              if (saved) await refreshData();
                            }}>Принять редакцию</button>
                            <button type="button" style={btnG} onClick={async () => {
                              const reason = window.prompt('Причина возврата');
                              if (!reason) return;
                              const saved = await saveRegulatoryRecord(`${API}/supervisor-acts/` + act.id, {
                                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ reviewDecision: 'returned', reviewReason: reason, contentRevision: act.contentRevision }),
                              });
                              if (saved) await refreshData();
                            }}>Вернуть</button>
                          </div>
                        )}
                        {act.findings && (
                          <p style={{ color: C.text, margin: '4px 0 0', fontSize: '11px' }}>
                            <b>Обнаружено:</b> {act.findings}
                          </p>
                        )}
                        {act.recommendations && (
                          <p style={{ color: C.text, margin: '4px 0 0', fontSize: '11px' }}>
                            <b>Рекомендации:</b> {act.recommendations}
                          </p>
                        )}
                        <p style={{ color: C.textMuted, margin: '4px 0 0', fontSize: '10px' }}>{act.date}</p>
                      </div>
                      {act.photoUrl && (
                        <img
                          src={fileSrc(act.photoUrl)}
                          alt=""
                          onClick={() => setShowPhotoModal(fileSrc(act.photoUrl))}
                          style={{ width: '56px', height: '56px', borderRadius: '6px', objectFit: 'cover', cursor: 'pointer', flexShrink: 0 }}
                        />
                      )}
                    </div>
                  </div>
                ));
              })()}
            </div>

            <div id="supervisor-materials" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>📦 Входной контроль материалов</b>
              {(() => {
                const { rows, issue } = confirmedQualityJournalRows({
                  rows: materialInspections, project: myProject, qualityJournalLoadState,
                  companyContext, user, kind: 'inspections',
                });
                if (issue) return <p role="alert" style={{ color: C.warning, fontSize: '12px' }}>{issue}</p>;
                if (rows.length === 0) {
                  return (
                    <p style={{ color: C.textMuted, fontSize: '12px' }}>
                      Записей нет. Появятся когда подрядчик примет накладную на материал.
                    </p>
                  );
                }
                const pending = rows.filter((row) => !row.inspected).length;
                return (
                  <div>
                    {pending > 0 && (
                      <p style={{ color: C.warning, fontSize: '12px', marginBottom: '8px' }}>
                        ⏳ {pending} материала ждут отметки о входном контроле
                      </p>
                    )}
                    {rows.slice(0, 8).map((row) => (
                      <div
                        key={row.id}
                        style={{
                          padding: '8px 10px',
                          backgroundColor: C.bg,
                          borderRadius: '6px',
                          marginBottom: '4px',
                          border: `1px solid ${C.border}`,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <div style={{ flex: 1, overflow: 'hidden' }}>
                          <b style={{ fontSize: '11px', color: C.text }}>{row.materialName}</b>
                          <p style={{ color: C.textSec, margin: '2px 0', fontSize: '10px' }}>
                            {(row.quantity || 0) + ' ' + (row.unit || '') + ' · ' + (row.supplier || '—') + ' · ' + (row.receivedAt || '')}
                          </p>
                        </div>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: '10px',
                            fontSize: '10px',
                            fontWeight: '600',
                            backgroundColor: row.inspected ? C.successLight : C.warningLight,
                            color: row.inspected ? C.success : C.warning,
                          }}
                        >
                          {row.inspected ? '✅' : '⏳'}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div id="supervisor-journal" tabIndex={-1} style={{ ...card, padding: '20px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>📖 Журнал работ</b>
              {journal
                .slice(0, 10)
                .map((entry) => (
                  <div key={entry.id} style={{ padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
                    <b style={{ fontSize: '12px', color: C.text }}>{entry.description}</b>
                    <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>
                      {entry.masterName + ' · ' + entry.date + ' · ' + entry.status}
                    </p>
                  </div>
                ))}
              {journal.length === 0 && (
                <p style={{ color: C.textMuted, fontSize: '12px' }}>Записей нет</p>
              )}
            </div>
            <button type="button" style={{...btnG,minHeight:44,marginTop:12}} onClick={() => openWorkSection('supervisor-menu')}>К меню</button>
          </div>
        )}
      </div>
      <ProjectHiddenWorksActSignatureModal
        act={matches(editingAct) && assignedActs.some(item => item.id === editingAct.id) ? editingAct : null}
        mode="supervisor"
        setEditingAct={setEditingAct}
        setHiddenActs={setHiddenActs}
        C={C}
        card={card}
        inp={inp}
        btnG={btnG}
        btnO={btnO}
      />
      <ImagePreviewModal src={showPhotoModal} onClose={() => setShowPhotoModal(null)} />
      {previewContent && (
        <PreviewModal
          content={previewContent}
          title={previewTitle}
          onClose={() => setPreviewContent(null)}
          onPrint={doPrint}
        />
      )}
    </div>
  );
}
