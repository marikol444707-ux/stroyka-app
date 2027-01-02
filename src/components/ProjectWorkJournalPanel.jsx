import { RecordFocus } from '../features/navigation/RecordFocus';
import RussianPeriodField from './common/RussianPeriodField';
import { weatherForDate } from '../features/weather/projectWeather';
import {canPrepareStatement} from '../features/documents/statementPreview';
import React from 'react';
import { Check, FileText, ImageOff, LoaderCircle, ScrollText, Search, X } from 'lucide-react';

import useProtectedFileObjectUrl from '../features/uploads/useProtectedFileObjectUrl';
import WorkAcceptancePanel from '../features/work-acceptance/WorkAcceptancePanel';
import { usesWorkAcceptance } from '../features/work-acceptance/acceptance';
import WorkMaterialAccountingPanel from '../features/work-material-accounting/WorkMaterialAccountingPanel';
import { journalRowMatchesProject } from '../features/work-journal/journalProjectMatch';
import { formatRuDate } from '../utils/ruDate';
import { formatRub } from '../utils/formatMoney';
import { journalActClaims, journalActLabel } from '../utils/actedWorkJournal';
import { isManualOffEstimateWork } from '../features/work-assignment/manualWorkerAssignments';


function WorkJournalPhotoPreview({url, fileSrc, onOpen, C}) {
  const {src, loading, error} = useProtectedFileObjectUrl(url, fileSrc);
  const frameStyle = {
    width: '32px',
    height: '32px',
    flex: '0 0 32px',
    borderRadius: '6px',
    boxSizing: 'border-box',
  };

  if (loading) {
    return (
      <span
        role="status"
        aria-label="Фото ЖПР загружается"
        onClick={event => event.stopPropagation()}
        style={{...frameStyle, display:'flex', alignItems:'center', justifyContent:'center', color:C.textMuted, backgroundColor:C.bg, border:'1px solid ' + C.border}}
      >
        <LoaderCircle size={14}/>
      </span>
    );
  }

  if (error || !src) {
    return (
      <span
        role="status"
        aria-label="Фото ЖПР недоступно"
        title={error}
        onClick={event => event.stopPropagation()}
        style={{...frameStyle, display:'flex', alignItems:'center', justifyContent:'center', color:C.danger || C.textMuted, backgroundColor:C.bg, border:'1px solid ' + C.border}}
      >
        <ImageOff size={14}/>
      </span>
    );
  }

  return (
    <img
      src={src}
      alt="Фото к записи ЖПР"
      onClick={event => {
        event.stopPropagation();
        if (onOpen) onOpen(src);
      }}
      style={{...frameStyle, objectFit:'cover', cursor:'pointer'}}
    />
  );
}

export default function ProjectWorkJournalPanel({
  API, companyContext, user, onChanged,
  project,
  projects,
  workJournal = [],
  interimActs = [],
  workJournalPage = {},
  relatedJournals,
  resolveReportNotice, setShowNotifications,
  loadWorkJournalPage,
  weatherLog = [],
  listSearch,
  setListSearch,
  matchSearch,
  setShowJournalTableModal,
  showPreview,
  buildJPRContent,
  showStatement,
  setEditingJournal,
  getActStatusForJournal,
  setEditingAct,
  openConfirmModal,
  setRejectingEntry,
  canConfirm = false,
  showCustomerTotals = false,
  fileSrc,
  setShowPhotoModal,
  C,
  inp,
  btnB,
  btnG,
  btnGr,
  btnR,
  badge,
}) {
  const projectName = project.name;
  const projectId = project?.id || '';
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [focus, setFocus] = React.useContext(RecordFocus);
  const [notice, setNotice] = React.useState(null);
  const heading = React.useRef(null);
  const matchesScope = target => target?.recordType === 'master_report'
    && target.userId === user?.id && target.projectId === projectId
    && target.companyId === Number(companyContext?.selectedCompanyId);
  const fromBell = matchesScope(notice);
  const target = fromBell ? resolveReportNotice?.(notice.id) : null;
  const linkedRow = target?.project.id === projectId ? target.report : null;
  const incoming = matchesScope(focus) ? focus : null;
  React.useLayoutEffect(() => {
    if (!incoming) return;
    setDateFrom('');
    setDateTo('');
    setNotice(incoming);
    setFocus(null);
  }, [incoming, setFocus]);
  React.useLayoutEffect(() => {
    if (!fromBell) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'center' });
  }, [fromBell, notice]);
  const [acceptanceJournal, setAcceptanceJournal] = React.useState(null);
  const [materialJournal, setMaterialJournal] = React.useState(null);
  const workExecutionTotal = (work) => Number(work?.executionTotal ?? work?.execution_total ?? 0);
  const workCustomerTotal = (work) => Number(work?.customerTotal ?? work?.customer_total ?? work?.total ?? 0);
  const journalClaims = journalActClaims(interimActs);
  const projectWorks = workJournal.filter(item => journalRowMatchesProject(item, project, projects));
  // The existing journal cache can be paginated. Do not present a cache count as a server total.
  const pendingWorks = projectWorks.filter(work => !work.status || work.status === 'На проверке' || work.status === 'Автоматически из сметы').length;
  const unexpectedWorks = projectWorks.filter(item => item.unexpectedWorkId);
  const unexpectedTotal = unexpectedWorks.reduce((sum, item) => sum + workExecutionTotal(item), 0);
  const searchValue = String(listSearch || '').trim();
  const dateMatches = (item) => {
    const value = String(item.date || '').slice(0, 10);
    if (dateFrom && value < dateFrom) return false;
    if (dateTo && value > dateTo) return false;
    return true;
  };
  const filteredWorks = projectWorks.filter(item => (
    dateMatches(item) && matchSearch(searchValue, item.description, item.masterName || item.master_name, item.roomName, item.sectionName, item.workPackage, item.status)
  ));
  const queryMatches = String(workJournalPage.projectId || '') === String(projectId || '')
    && workJournalPage.projectName === projectName
    && (workJournalPage.search || '') === searchValue
    && (workJournalPage.dateFrom || '') === dateFrom
    && (workJournalPage.dateTo || '') === dateTo;
  React.useEffect(() => {
    if (fromBell || incoming || typeof loadWorkJournalPage !== 'function') return undefined;
    const timer = setTimeout(() => {
      loadWorkJournalPage({projectId, projectName, search: searchValue, dateFrom, dateTo, offset: 0});
    }, searchValue || dateFrom || dateTo ? 300 : 0);
    return () => clearTimeout(timer);
  }, [projectId, projectName, searchValue, dateFrom, dateTo, loadWorkJournalPage, fromBell, incoming]);

  const groupedByDate = {};
  const visibleWorks = fromBell ? (linkedRow ? [linkedRow] : []) : filteredWorks;
  visibleWorks.forEach(item => {
    if (!groupedByDate[item.date]) groupedByDate[item.date] = {};
    if (!groupedByDate[item.date][item.masterName]) groupedByDate[item.date][item.masterName] = [];
    groupedByDate[item.date][item.masterName].push(item);
  });

  return (
    <div>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '8px'}}>
        <b style={{color: C.text}}>Журнал производства работ</b>
        <div style={{alignItems:'center',display: 'flex', gap: '8px', flexWrap: 'wrap'}}>
          <button onClick={() => setShowJournalTableModal(project)} style={btnB}>
            <FileText size={14}/>📋 Таблица КС-6а
          </button>
          <button onClick={() => showPreview(profile => buildJPRContent(project, profile), 'ЖПР — ' + projectName, project)} style={btnG}>
            <ScrollText size={14}/>ЖПР
          </button>
          {canPrepareStatement(companyContext?.selectedCompany?.role || user?.role) && <button onClick={() => showStatement('КС-2',project)} style={btnG}>
            <FileText size={14}/>КС-2
          </button>}
        </div>
      </div>

      {fromBell ? (
        <section aria-label="Отчёт из уведомления" style={{ marginBottom: '12px' }}>
          <h3 ref={heading} tabIndex={-1} style={{ color: C.text, fontSize: '15px' }}>Отчёт из уведомления</h3>
          {!linkedRow && <p role="status">Отчёта нет в текущем списке на проверку.</p>}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" style={btnG} onClick={() => setNotice(null)}>Весь журнал</button>
            <button type="button" style={btnB} onClick={() => {
              setFocus({ ...notice, recordType: 'master_report_return' });
              setNotice(null);
              setShowNotifications(true);
            }}>К уведомлениям</button>
          </div>
        </section>
      ) : <>
        <div style={{color:C.textSec, fontSize:'13px', marginBottom:'10px'}}>
          <b style={{color:pendingWorks ? C.warning : C.text}}>На проверке: {pendingWorks}</b>
          {' · в загруженных записях (' + projectWorks.length + ')'}
        </div>
        {relatedJournals}

        {unexpectedWorks.length > 0 && (
          <div style={{marginBottom: '12px', padding: '10px 12px', backgroundColor: '#fef3c7', border: '1.5px solid #fbbf24', borderRadius: '10px', fontSize: '13px', color: '#78350f'}}>
            🆕 <b>Работы вне сметы:</b> {unexpectedWorks.length} позиц. на <b style={{whiteSpace:'nowrap'}}>{formatRub(unexpectedTotal).replace(/ ₽$/, '\u00A0₽')}</b> (оформлены доп.соглашениями) — подсвечены жёлтым в списке ниже
          </div>
        )}

        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:'8px',alignItems:'center',marginBottom:'10px'}}>
          <div style={{position: 'relative', minWidth: 0}}>
            <Search size={14} style={{position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted}}/>
            <input
              placeholder="🔍 Поиск по работам, мастерам, помещению"
              value={listSearch}
              onChange={event => setListSearch(event.target.value)}
              style={{...inp, marginBottom: 0, paddingLeft: '32px', fontSize: '12px', padding: '6px 8px 6px 32px'}}
            />
          </div>
          <RussianPeriodField label="Период с" value={dateFrom} onChange={setDateFrom} style={{...inp,fontSize:'12px',padding:'6px 8px'}} />
          <RussianPeriodField label="Период по" value={dateTo} onChange={setDateTo} style={{...inp,fontSize:'12px',padding:'6px 8px'}} />
          {queryMatches && (workJournalPage.loading || workJournalPage.error) && (
            <p style={{gridColumn:'1 / -1',color:workJournalPage.error ? C.danger : C.textMuted,fontSize:'11px',margin:'-2px 0 0'}}>
              {workJournalPage.error || 'Ищу записи ЖПР на сервере...'}
            </p>
          )}
        </div>
      </>}

      {Object.keys(groupedByDate).sort().reverse().map(date => {
        const weather = weatherForDate(weatherLog,project,date);
        return (
          <div key={date} style={{marginBottom: '16px'}}>
            <div style={{display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px'}}>
              <b style={{color: C.text, fontSize: '13px'}}>{formatRuDate(date)}</b>
              {weather && <span style={{fontSize: '12px', color: C.info}}>{'🌤️ ' + weather.condition + ' ' + weather.temperature + '°C'}</span>}
            </div>

            {Object.keys(groupedByDate[date]).map(masterName => (
              <div key={masterName} style={{marginBottom: '8px'}}>
                <p style={{color: C.accent, fontSize: '12px', fontWeight: '600', margin: '0 0 6px'}}>{'👷 ' + masterName}</p>
                {groupedByDate[date][masterName].map(item => {
                  const executionTotal = workExecutionTotal(item);
                  const customerTotal = workCustomerTotal(item);
                  const showCustomerTotal = showCustomerTotals && Math.abs(customerTotal - executionTotal) > 1;
                  return (
                  <div
                    key={item.id}
                    onClick={() => usesWorkAcceptance(item) ? setAcceptanceJournal(item) : setEditingJournal(item)}
                    style={{
                      padding: '8px 10px',
                      backgroundColor: item.unexpectedWorkId ? '#fef3c7' : C.bg,
                      borderRadius: '8px',
                      marginBottom: '4px',
                      border: '1.5px solid ' + (item.unexpectedWorkId ? '#fbbf24' : C.border),
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap', gap: '6px', overflowWrap: 'anywhere',
                      cursor: 'pointer',
                    }}
                  >
                    <div>
                      <b style={{fontSize: '12px', color: C.text}}>
                        {item.description}
                        {item.unexpectedWorkId ? <span title="Непредвиденная работа (доп.соглашение)" style={{marginLeft: '4px', color: C.warning}}>🆕</span> : null}
                        {isManualOffEstimateWork(item) ? <span title="Разовая работа вне сметы" style={{marginLeft: '4px', color: C.warning, fontSize: '10px', fontWeight: 700}}>{' · вне сметы'}</span> : null}
                        {item.hiddenWork ? (() => {
                          const status = getActStatusForJournal(item);
                          return (
                            <span
                              title={status && status.act ? 'Открыть печатную форму АОСР' : 'Позиция актируется в АОСР'}
                              style={{marginLeft: '4px', cursor: status && status.act ? 'pointer' : 'default'}}
                              onClick={event => {
                                if (status && status.act) {
                                  event.stopPropagation();
                                  setEditingAct(status.act);
                                }
                              }}
                            >
                              🔒{status ? status.icon : ''}
                            </span>
                          );
                        })() : null}
                      </b>
                      {usesWorkAcceptance(item) && <button type="button" style={{...btnB, margin: '6px'}} onClick={event => { event.stopPropagation(); setAcceptanceJournal(item); }}>{item.status === 'На проверке' && canConfirm ? 'Проверить работу' : 'Приёмка и доработка'}</button>}
                      {item.materialAccountingVersion === 2 && item.status !== 'На доработке' && <button type="button" style={{...btnB, margin: '6px 0'}} onClick={event => { event.stopPropagation(); setMaterialJournal(item); }}>Материалы и брак</button>}
                      <p style={{color: C.textSec, margin: '1px 0', fontSize: '11px'}}>
                        {item.quantity + ' ' + item.unit + (item.roomName ? ' · ' + item.roomName : '')}
                      </p>
                    </div>

                    <div style={{display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap'}}>
                      <div style={{textAlign: 'right'}}>
                        <b style={{display: 'block', color: C.success, fontSize: '12px', whiteSpace: 'nowrap'}}>{formatRub(executionTotal).replace(/ ₽$/, '\u00A0₽')}</b>
                        {showCustomerTotal && <span style={{display: 'block', color: C.textMuted, fontSize: '10px', whiteSpace: 'nowrap'}}>заказч. {formatRub(customerTotal).replace(/ ₽$/, '\u00A0₽')}</span>}
                      </div>
                      {canConfirm && !usesWorkAcceptance(item) && item.status === 'На проверке' && (
                        <>
                          <button onClick={event => { event.stopPropagation(); openConfirmModal(item); }} style={{...btnGr, padding: '3px 8px', fontSize: '11px'}} title="Принять (можно пересчитать)">
                            <Check size={11}/>Принять
                          </button>
                          <button aria-label="Отклонить" onClick={event => { event.stopPropagation(); setRejectingEntry(item); }} style={{...btnR, padding: '3px 8px', fontSize: '11px'}} title="Отклонить">
                            <X size={11}/>
                          </button>
                        </>
                      )}
                      {item.status === 'Подтверждено' && <span style={badge(C.success, C.successLight, C.successBorder)}>✅</span>}
                      {journalClaims.get(Number(item.id)) && (
                        <span style={{ color: C.accent, fontSize: '10px', fontWeight: 700 }}>
                          {journalActLabel(journalClaims.get(Number(item.id)))}
                        </span>
                      )}
                      {item.status === 'На доработке' && <span style={badge(C.warning, C.warningLight, C.warningBorder)}>На доработке</span>}
                      {item.status === 'Отклонено' && <span style={badge(C.danger, C.dangerLight, C.dangerBorder)}>❌</span>}
                      {item.photoUrl && (
                        <WorkJournalPhotoPreview
                          url={item.photoUrl.split(',')[0]}
                          fileSrc={fileSrc}
                          onOpen={setShowPhotoModal}
                          C={C}
                        />
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            ))}
          </div>
        );
      })}

      {!fromBell && projectWorks.length === 0 && (
        <p style={{color: C.textMuted, textAlign: 'center', padding: '20px'}}>Работ нет. Когда мастер отметит выполненный объём в разделе «Работы», он появится здесь.</p>
      )}
      {!fromBell && typeof loadWorkJournalPage === 'function' && queryMatches && workJournalPage.hasMore && (
        <button
          type="button"
          onClick={() => loadWorkJournalPage({projectId, projectName, search: searchValue, dateFrom, dateTo, offset: filteredWorks.length})}
          disabled={workJournalPage.loading}
          style={{...btnB, width:'100%', justifyContent:'center', marginTop:'12px', opacity:workJournalPage.loading ? 0.65 : 1}}
        >
          {workJournalPage.loading ? 'Загружаю ЖПР...' : 'Загрузить ещё записи ЖПР'}
        </button>
      )}
      {!fromBell && queryMatches && workJournalPage.error && (
        <p style={{color: C.danger, fontSize:'12px', margin:'8px 0 0'}}>{workJournalPage.error}</p>
      )}
      {acceptanceJournal && <WorkAcceptancePanel journal={acceptanceJournal} {...{API, companyContext, user, C, onChanged}} onClose={() => setAcceptanceJournal(null)} />}
      {materialJournal && <WorkMaterialAccountingPanel journal={materialJournal} {...{API, companyContext, user, C, onChanged}} onClose={() => setMaterialJournal(null)} />}
    </div>
  );
}
