import { useCabinetNotices } from './useCabinetNotices';
import '../styles/cabinetFieldFocus.css';
import { businessDate, useCompanyZone, companyStamp, moscowTime } from '../utils/moscowTime';
import './customerDay.css';
import { ruCount } from '../utils/ruPlural';
import SubmitButton from './common/SubmitButton';
import { confirmAction } from '../utils/actionDialogs';
import React from 'react';
import WorkJournalPhotos from './WorkJournalPhotos';
import { customerProject, customerProjectRecord, customerRemark } from '../features/customer-cabinet/projectSelection';
import useCustomerCommands from '../features/customer-cabinet/useCustomerCommands';
import { customerProgress } from '../features/customer-cabinet/progress';
import useProgressData from '../features/customer-cabinet/useProgressData';
import { hasChangePrice } from '../utils/estimateChangeUtils';
import { customerActRows } from '../features/customer-cabinet/actAmounts';
import { customerSettlementJournal, SIGNED_SETTLEMENT_STATUSES } from '../features/customer-cabinet/statementJournal';
import { buildCustomerActPreview, customerStatementPeriod } from '../features/customer-cabinet/actPreview';
import { customerRecordsScope } from '../features/customer-cabinet/useCustomerRecordsLoader';
import CustomerDocuments, { recordLoadIssue } from '../features/customer-cabinet/CustomerDocuments';
import CustomerPayments from '../features/customer-cabinet/CustomerPayments';
import CustomerSettlementPanel from '../features/customer-settlement/CustomerSettlementPanel';
import CustomerWarranty from '../features/customer-cabinet/CustomerWarranty';
import CustomerHiddenActs from '../features/customer-cabinet/CustomerHiddenActs';
import PreviewModal from './PreviewModal';
import ImagePreviewModal from './ImagePreviewModal';
import CabinetWorkSearch from './CabinetWorkSearch';
import { Eye, Check, X, Plus, Building2, ChartNoAxesCombined, Camera, ClipboardCheck, ListChecks, Calculator, Files, Folder, Wallet, MessageSquare, ShieldCheck } from 'lucide-react';
import { formatQuantity, formatRub } from '../utils/formatMoney';
import { AccountAccessButton } from '../features/account/AccountProfileModal';
import { API } from '../api';
import { customerBudgetAmount, roundedContractTotal } from '../features/customer-cabinet/contractTotal';

const CUSTOMER_WORK_LINKS = [
  ['Объект', 'customer-object', Building2],
  ['Ход работ', 'customer-progress', ChartNoAxesCombined],
  ['Фото и журнал', 'customer-journal', Camera],
  ['АОСР', 'customer-acts', ClipboardCheck],
  ['Согласования', 'customer-approvals', ListChecks],
  ['Смета', 'customer-estimate', Calculator],
  ['КС-2 и КС-3', 'customer-statements', Files],
  ['Документы', 'customer-documents', Folder],
  ['Расчёты', 'customer-settlement', Wallet],
  ['Замечания', 'customer-remarks', MessageSquare],
  ['Гарантия', 'customer-warranty', ShieldCheck],
];

function openWorkSection(id) {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView?.({ block: 'start' });
  target.focus({ preventScroll: true });
}

function RemarkCard({ remark, C, selected = false }) {
  const zone = useCompanyZone();
  return (
    <div
      role={selected ? 'group' : undefined}
      aria-label={selected ? 'Замечание из уведомления' : undefined}
      style={{
        padding: selected ? '12px' : '8px 10px',
        backgroundColor: selected ? 'var(--c-accent-light)' : C.bg,
        borderRadius: selected ? '12px' : '6px',
        margin: selected ? '0 0 12px' : '4px 0 0',
        border: selected ? '1px solid var(--c-accent-border)' : `1px solid ${C.border}`,
        overflowWrap: 'anywhere',
      }}
    >
      <b style={{ fontSize: selected ? '14px' : '12px', color: C.text }}>
        {remark.violation || remark.description || '(пусто)'}
      </b>
      <p style={{ color: C.textSec, margin: '2px 0', fontSize: selected ? '13px' : '11px' }}>
        {(remark.status || '') + (remark.deadline ? ' · до ' + companyStamp(remark.deadline, zone) : '')}
      </p>
    </div>
  );
}

export default function CustomerCabinetPage(props) {
  const businessZone = useCompanyZone();
  const {
    user,
    projects,
    handleLogout,
    C,
    card,
    btnG,
    btnB:secondary,
    btnO:primary,
    btnGr,
    btnR,
    inp,
    listSearch,
    setListSearch,
    matchSearch,
    computeNotifications,
    workJournal,
    fmtMeasure,
    setShowPhotoModal,
    fileSrc,
    projectStages,
    hiddenActs,
    unexpectedWorksList,
    isApprovedEstimateChangeStatus,
    refreshData,
    showPreview,
    buildSupplementaryAgreementContent,
    estimatePackage,
    sectionsOfEstimate,
    estimateItemMaterialSum,
    estimateItemTotal,
    projectPayments,
    prescriptionsList,
    showPhotoModal,
    previewContent,
    previewTitle,
    setPreviewContent,
    doPrint,
    projectDocuments,
    projectLetters,
    warrantyDefects,
    customerRecordsLoadState,
  } = props;

  const myProject = customerProject(projects, user);
  const btnO = {...primary, background:'#006b51', color:'#fff', minHeight:44};
  const btnB = {...secondary, background:'var(--c-info-light)', color:'var(--c-info)', border:'1px solid var(--c-info-border)', minHeight:44};
  const stageIssue = myProject && recordLoadIssue(customerRecordsLoadState, 'stages', myProject, user);
  const stageLoadFailed = myProject && customerRecordsLoadState?.stages?.scope === customerRecordsScope(user, myProject.companyId ?? myProject.company_id, myProject.id)
    && customerRecordsLoadState?.stages?.status === 'error';
  const stages = myProject && !stageIssue ? (projectStages || []).filter(stage => customerProjectRecord(stage, myProject)) : [];
  const completed = stages.filter(stage => stage.status === 'Завершён').length;
  const approvalIssue = myProject && recordLoadIssue(customerRecordsLoadState, 'extraWorks', myProject, user);
  const pending = !myProject || approvalIssue ? [] : (unexpectedWorksList || []).filter(
    row => customerProjectRecord(row, myProject) && row.status === 'Ожидает согласования' && hasChangePrice(row)
  );
  const progressData = useProgressData(myProject, user.id, workJournal);
  const confirmedJournal = progressData.journal;
  // The customer cabinet receives the unfiltered journal as well. Keep the
  // pending rows so an empty KS preview explains the missing signed interim act
  // instead of incorrectly saying that there are no recorded works.
  const pendingInterimActRows = (workJournal || [])
    .filter(row => customerProjectRecord(row, myProject))
    .filter(row => {
      const status = String(row.status || '');
      if (['Аннулирован', 'Отклонено'].includes(status)) return false;
      if (row.settlementActStatus != null) {
        return !SIGNED_SETTLEMENT_STATUSES.has(String(row.settlementActStatus));
      }
      return status !== 'Подтверждено';
    });
  const progress = progressData.loading || progressData.error
    ? { percent: null, plan: null, done: null, source: progressData.error ? 'error' : 'loading' }
    : customerProgress(myProject, progressData.estimates, confirmedJournal);
  const contractTotal = progress.plan == null ? null : roundedContractTotal(progressData.estimates);
  const budgetShown = customerBudgetAmount(myProject, progressData.estimates.length ? contractTotal : null,
    progress.source === 'manual' ? null : progress.plan);
  const progressUnavailable = progressData.loading ? 'Загрузка данных…'
    : progressData.error ? 'Данные временно недоступны.' : '';
  const progressLabel = progress.source === 'loading' ? 'Загрузка данных'
    : progress.source === 'error' ? 'Данные временно недоступны.'
    : progress.source === 'conflict' ? 'Требуется уточнить активную смету'
    : progress.source === 'partial' ? 'Расчёт по связанным работам; есть работы без связи со сметой'
    : progress.source === 'unlinked' ? 'Есть работы без связи с активной сметой'
    : !Number.isFinite(progress.percent) ? 'Нет данных для расчёта'
    : progress.source === 'confirmed' ? 'По подтверждённым объёмам работ сметы' : 'Оценка подрядчика';
  const budgetLabel = budgetShown == null ? progressUnavailable || 'Бюджет не определён' : formatRub(budgetShown);
  const statementJournal = customerSettlementJournal(confirmedJournal);
  const statementPeriod = customerStatementPeriod(statementJournal, businessZone);
  let actRows = null;
  let actIssue = progressUnavailable || (myProject ? recordLoadIssue(customerRecordsLoadState, 'extraWorks', myProject, user) : 'Объект не выбран');
  if (!actIssue) {
    try {
      actRows = customerActRows(myProject, progressData.estimates, statementJournal, unexpectedWorksList);
      if (actRows) Object.defineProperty(actRows, 'period', {value: statementPeriod, enumerable: false});
    }
    catch (error) { actIssue = error.message; }
  }
  const hasActRows = actRows && Object.values(actRows).some(rows => rows.length);
  const excludedActCount = actRows?.excludedEntries?.length || 0;
  const projectScope = String(user.id) + ':' + (myProject?.companyId ?? myProject?.company_id) + ':' + myProject?.id;
  const commands = useCustomerCommands({
    scope: projectScope,
    companyId: myProject?.companyId ?? myProject?.company_id,
    refresh: refreshData,
  });

  const ownRemarks = (prescriptionsList || []).filter(row => customerRemark(row, myProject, user));
  const notices = useCabinetNotices(myProject ? computeNotifications({
    project: myProject,
    unexpectedWorksList: pending,
    prescriptionsList: ownRemarks,
    hiddenActs: recordLoadIssue(customerRecordsLoadState, 'hiddenActs', myProject, user)
      ? [] : (hiddenActs || []).filter(row => customerProjectRecord(row, myProject)),
  }) : [], { unx: 'customer-approvals', aosr: 'customer-acts', prescription: 'customer-remarks' }, openWorkSection, projectScope);
  // Keep the selected remark above the form even when it is older than the first ten.
  const selectedId = notices.activeTarget === 'customer-remarks' ? notices.activeItem?.prescriptionId : null;
  const selectedRemark = selectedId != null ? ownRemarks.find(row => row.id === selectedId) : null;
  const visibleRemarks = selectedRemark ? ownRemarks.filter(row => row.id !== selectedId) : ownRemarks.slice(0, 10);

  return (
    <div className="safe-page customer-cabinet cabinet-field-focus" style={{ minHeight: '100vh', backgroundColor: C.bg, '--safe-pad-top': '20px', '--safe-pad-x': '20px', '--safe-pad-bottom': '20px' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap:'wrap', gap:10, overflowWrap:'anywhere', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Building2 aria-hidden="true" size={26}/>
            <div>
              <b style={{ color: C.text, fontSize: '18px', display: 'block' }}>Кабинет заказчика</b>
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
        <section className="customer-day" aria-label="Ход строительства">
          <h2>Ход строительства</h2>
          {myProject && <div id="customer-object" tabIndex={-1}>
            <div>
              <b>{myProject.name}</b>
              {myProject.status && <p>Статус: {myProject.status}</p>}
              <p>{progressUnavailable || progressLabel}</p>
            </div>
            {Number.isFinite(progress.percent) && (
              <div className="customer-meter" style={{'--progress':Math.min(100,Math.max(0,progress.percent)) + '%'}}
                role="progressbar" aria-label="Готовность объекта" aria-valuenow={progress.percent}>
                <strong>{progress.percent}%</strong>
              </div>
            )}
          </div>}
          <nav id="customer-menu" tabIndex={-1} aria-label="Меню">
            {CUSTOMER_WORK_LINKS.map(([label, id, Icon]) => (
              <button key={id} type="button" disabled={!myProject} aria-controls={myProject ? id : undefined}
                style={{minHeight:44}} aria-label={label} onClick={() => openWorkSection(id)}>
                <Icon size={19} aria-hidden="true"/><span>{label}</span>
                {id === 'customer-approvals' && pending.length > 0 && <strong>{pending.length}</strong>}
              </button>
            ))}
          </nav>
          {pending.length > 0 && <p role="status">Изменения к смете на согласовании — {pending.length}</p>}
        </section>

        {commands.error && <p role="alert" style={{ ...card, color: C.danger, padding: '12px' }}>{commands.error}</p>}
        {progressData.error && <p role="alert" style={{ ...card, color: C.danger, padding: '12px' }}>{progressData.error}</p>}
        {!myProject ? (
          <div style={{ ...card, padding: '40px', textAlign: 'center' }}>
            <p style={{ color: C.textMuted }}>{props.initialDataLoaded === false ? 'Загрузка…' : 'Объект не найден. Обратитесь к подрядчику.'}</p>
          </div>
        ) : (
          <div>
            {notices.list}

            <section id="customer-progress" tabIndex={-1} aria-label="Ход работ">
            {(() => {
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
                    <b style={{ color: C.text, fontSize: '14px' }}>👷 Что выполнено по объекту (последние 30 дней)</b>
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
                      {ruCount(last30.length, 'работа', 'работы', 'работ')}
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
                      <b style={{ color: C.info, fontSize: '12px' }}>📅 Сегодня сделано: {ruCount(todayList.length, 'работа', 'работы', 'работ')}</b>
                    </div>
                  )}
                  <CabinetWorkSearch entries={last30} query={listSearch} onChange={setListSearch}
                    matchSearch={matchSearch} C={C} inp={inp}>
                    {(entry) => (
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
                              {companyStamp(entry.confirmedAt || entry.date, businessZone)}
                            </p>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <b style={{ fontSize: '12px', color: C.text }}>{fmtMeasure(entry.quantity, entry.unit)}</b>
                            <WorkJournalPhotos urls={entry.photoUrl} fileSrc={fileSrc} onOpen={setShowPhotoModal}/>
                          </div>
                        </div>
                    )}
                  </CabinetWorkSearch>
                </div>
              );
            })()}

            <div className="grid-3-mobile-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '12px', marginBottom: '16px' }}>
              <div style={{ ...card, padding: '16px', textAlign: 'center' }}>
                <p style={{ color: C.textSec, fontSize: '12px', margin: '0 0 4px' }}>Прогресс по этапам</p>
                <b style={{ color: C.accent, fontSize: '16px' }}>
                  {stageIssue ? '—' : stages.length ? 'Завершено ' + completed + ' из ' + stages.length : '—'}
                </b>
              </div>
              <div style={{ ...card, padding: '16px', textAlign: 'center' }}>
                <p style={{ color: C.textSec, fontSize: '12px', margin: '0 0 4px' }}>Бюджет</p>
                <b style={{ color: C.text, fontSize: '16px' }}>{budgetLabel}</b>
              </div>
              <div style={{ ...card, padding: '16px', textAlign: 'center' }}>
                <p style={{ color: C.textSec, fontSize: '12px', margin: '0 0 4px' }}>Срок сдачи</p>
                <b style={{ color: C.text, fontSize: '14px' }}>{myProject.deadline ? moscowTime(myProject.deadline, false, businessZone) : 'Не указан'}</b>
              </div>
            </div>

            <div style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>📋 Этапы</b>
              {stages
                .map((stage) => (
                  <div
                    key={stage.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '8px 0',
                      borderBottom: `1px solid ${C.border}`,
                    }}
                  >
                    <div>
                      <b style={{ fontSize: '13px', color: C.text }}>{stage.name}</b>
                      <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>
                        {[stage.startDate,stage.endDate].filter(Boolean).map(date => moscowTime(date, false, businessZone)).join(' — ') || 'Срок не указан'}
                      </p>
                    </div>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        backgroundColor:
                          stage.status === 'Завершён'
                            ? C.successLight
                            : stage.status === 'В работе'
                              ? C.warningLight
                              : C.bg,
                        color:
                          stage.status === 'Завершён'
                            ? C.success
                            : stage.status === 'В работе'
                              ? C.warning
                              : C.textSec,
                      }}
                    >
                      {stage.status}
                    </span>
                  </div>
                ))}
              {stageIssue ? <div>
                <p role="status" style={{ color: C.textMuted, fontSize: '12px' }}>{stageIssue}</p>
                {stageLoadFailed && <button type="button" style={btnB}
                  onClick={() => Promise.resolve(refreshData?.('projects')).catch(() => {})}>Повторить загрузку этапов</button>}
              </div> : stages.length === 0 && (
                <p style={{ color: C.textMuted, fontSize: '12px' }}>Этапы не добавлены</p>
              )}
            </div>

            </section>

            <div id="customer-acts" tabIndex={-1}>
              {notices.backToNotice('customer-acts')}
              <CustomerHiddenActs project={myProject} user={user} rows={hiddenActs}
                loadState={customerRecordsLoadState} refresh={() => refreshData('projects')} C={C} card={card} />
            </div>

            <div id="customer-approvals" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              {notices.backToNotice('customer-approvals')}
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>🆕 Изменения к смете</b>
              {(() => {
                if (approvalIssue) return <p role="status">{approvalIssue}</p>;
                const approved = (unexpectedWorksList || []).filter(
                  (row) => customerProjectRecord(row, myProject)
                    && (isApprovedEstimateChangeStatus(row.status) || row.status === 'Отклонено')
                );
                if (pending.length === 0 && approved.length === 0) {
                  return <p style={{ color: C.textMuted, fontSize: '12px' }}>Изменений нет — работаем по активной смете.</p>;
                }
                return (
                  <div>
                    {pending.length > 0 && (
                      <div style={{ marginBottom: '10px' }}>
                        <b style={{ color: C.warning, fontSize: '12px' }}>⏳ Ждут моего согласования ({pending.length}):</b>
                        {pending.map((row) => (
                          <div
                            key={row.id}
                            style={{
                              padding: '12px',
                              backgroundColor: '#fef3c7',
                              borderRadius: '8px',
                              marginTop: '6px',
                              border: '1.5px solid #fbbf24',
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: '10px',
                                backgroundColor: 'rgba(249,115,22,.15)',
                                color: '#9a3412',
                                fontSize: '10px',
                                fontWeight: '700',
                                marginBottom: '4px',
                              }}
                            >
                              {row.changeType || 'Работа вне сметы'}
                            </span>
                            <b style={{ fontSize: '13px', color: '#78350f' }}>{row.description}</b>
                            <p style={{ color: '#78350f', margin: '4px 0', fontSize: '12px' }}>
                              {[
                                row.quantity != null && [formatQuantity(row.quantity),row.unit].filter(Boolean).join(' '),
                                row.price > 0 && formatRub(row.price) + (row.unit ? '/' + row.unit : ''),
                                Number(row.total) !== 0 && Number.isFinite(Number(row.total)) && 'итого ' + formatRub(row.total),
                              ].filter(Boolean).join(' · ')}
                            </p>
                            <p style={{ color: '#92400e', margin: '0 0 8px', fontSize: '11px' }}>
                              {'Запросил: ' + (row.addedBy || 'не указано') + (row.reason ? ' · Причина: ' + row.reason : '')}
                            </p>
                            <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
                              <button
                                onClick={async () => {
                                  if (!(await confirmAction(`Согласовать изменение «${row.description}» на ${formatRub(row.total || 0)}?`))) return;
                                  await commands.run('/unexpected-works/' + row.id + '/customer-decision', {
                                    method: 'POST',
                                    body: { decision: 'approve', revision: row.revision },
                                  });
                                }}
                                disabled={commands.blocked}
                                style={{ ...btnGr, padding: '5px 10px', fontSize: '11px' }}
                              >
                                <Check size={11} />
                                Согласен
                              </button>
                              <button
                                onClick={async () => {
                                  if (!(await confirmAction(`Отказать в выполнении «${row.description}»?`))) return;
                                  await commands.run('/unexpected-works/' + row.id + '/customer-decision', {
                                    method: 'POST',
                                    body: { decision: 'reject', revision: row.revision },
                                  });
                                }}
                                disabled={commands.blocked}
                                style={{ ...btnR, padding: '5px 10px', fontSize: '11px' }}
                              >
                                <X size={11} />
                                Не согласен
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {approved.length > 0 && (
                      <div>
                        <b style={{ color: C.text, fontSize: '12px' }}>Принятые решения ({approved.length}):</b>
                        {approved.slice(0, 5).map((row) => (
                          <div
                            key={row.id}
                            style={{
                              padding: '8px 12px',
                              backgroundColor: C.bg,
                              borderRadius: '6px',
                              marginTop: '4px',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '8px',
                              fontSize: '11px',
                            }}
                          >
                            <span style={{ color: C.textSec }}>
                              {[row.description, row.status, formatRub(row.total || 0), row.approvedAt && companyStamp(row.approvedAt, businessZone)].filter(Boolean).join(' · ')}
                            </span>
                            {isApprovedEstimateChangeStatus(row.status) && !hasChangePrice(row) &&
                              <small role="alert">Подрядчику нужно сверить стоимость соглашения до печати.</small>}
                            {isApprovedEstimateChangeStatus(row.status) && hasChangePrice(row) && <button
                              onClick={() => showPreview(buildSupplementaryAgreementContent(row, myProject), 'Доп.соглашение № ' + (row.agreementNumber || '____'))}
                              style={{ ...btnB, padding: '3px 8px', fontSize: '10px' }}
                              title="Распечатать доп.соглашение"
                            >
                              <Eye size={10} />
                              📜
                            </button>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div id="customer-estimate" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>📐 Согласованная смета договора</b>
              {(() => {
                if (progressUnavailable) return <p>{progressUnavailable}</p>;
                const activeEstimates = progressData.estimates;
                const estimate = activeEstimates[0];
                if (activeEstimates.length === 0) {
                  return <p style={{ color: C.textMuted, fontSize: '12px' }}>Смета подрядчиком ещё не загружена.</p>;
                }
                const planDone = progress;
                const duplicatePackages = new Set(activeEstimates.map(estimatePackage)).size !== activeEstimates.length;
                return (
                  <div>
                    {duplicatePackages && <p role="alert" style={{ color: C.warning, fontSize: '12px', margin: '0 0 8px' }}>Требуется уточнить текущую согласованную версию сметы.</p>}
                    <p style={{ color: C.text, fontSize: '13px', margin: '0 0 8px' }}>
                      <b>{activeEstimates.length === 1 ? estimate.name : 'Согласованные пакеты: ' + activeEstimates.length}</b>
                      {activeEstimates.length === 1 ? ' · 📁 ' + estimatePackage(estimate) + ' · v' + (estimate.version || '1.0') : ''}
                    </p>
                    {activeEstimates.length > 1 && !duplicatePackages && <ul style={{ margin: '0 0 8px', paddingLeft: '18px', color: C.textSec, fontSize: '12px' }}>
                      {activeEstimates.map(row => <li key={row.id}>{row.name} · {estimatePackage(row)} · v{row.version || '1.0'}</li>)}
                    </ul>}
                    <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
                      <div style={{ padding: '10px', backgroundColor: C.bg, borderRadius: '8px' }}>
                        <p style={{ color: C.textSec, fontSize: '11px', margin: '0 0 4px' }}>Смета с материалами</p>
                        <b style={{ color: C.text, fontSize: '14px' }}>{planDone.plan === null ? 'Нет точного расчёта' : formatRub(contractTotal)}</b>
                      </div>
                      <div style={{ padding: '10px', backgroundColor: C.successLight, borderRadius: '8px' }}>
                        <p style={{ color: C.success, fontSize: '11px', margin: '0 0 4px' }}>Выполнено</p>
                        <b style={{ color: C.success, fontSize: '14px' }}>{planDone.done === null ? 'Нет точного расчёта' : formatRub(planDone.done)}</b>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        let html =
                          '<h2>Сметы объекта</h2><p>Объект: ' +
                          myProject.name +
                          '</p><table><tr><th>Пакет</th><th>Раздел</th><th>Работа</th><th>Ед.</th><th>Кол-во</th><th>Цена работ</th><th>Материалы</th><th>Сумма</th></tr>';
                        activeEstimates.forEach((currentEstimate) =>
                          sectionsOfEstimate(currentEstimate).forEach((section) =>
                            (section.items || []).forEach((item) => {
                              html +=
                                '<tr><td>' +
                                estimatePackage(currentEstimate) +
                                '</td><td>' +
                                (section.name || '') +
                                '</td><td>' +
                                (item.name || '') +
                                '</td><td>' +
                                (item.unit || '') +
                                '</td><td>' +
                                formatQuantity(item.quantity || 0) +
                                '</td><td>' +
                                Number(item.priceWork || 0).toLocaleString('ru-RU') +
                                '</td><td>' +
                                Math.round(estimateItemMaterialSum(item)).toLocaleString('ru-RU') +
                                '</td><td>' +
                                Math.round(estimateItemTotal(item)).toLocaleString('ru-RU') +
                                '</td></tr>';
                            })
                          )
                        );
                        html +=
                          '<tr><td colspan=7><b>ИТОГО:</b></td><td><b>' +
                          formatRub(contractTotal) + '</b></td></tr></table>';
                        showPreview(html, 'Сметы — ' + myProject.name);
                      }}
                      style={btnB}
                    >
                      <Eye size={14} />
                      📄 Посмотреть смету
                    </button>
                  </div>
                );
              })()}
            </div>

            <div id="customer-statements" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>
                📄 Расчёты КС-2 и КС-3
              </b>
              <div style={{alignItems:'center', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button disabled={Boolean(actIssue) || !hasActRows} onClick={() => showPreview(buildCustomerActPreview(myProject, actRows, 'ks2'), 'Расчёт КС-2 — ' + myProject.name)} style={btnO}>
                  <Eye size={14} />
                  📄 КС-2 (приёмка работ)
                </button>
                <button disabled={Boolean(actIssue) || !hasActRows} onClick={() => showPreview(buildCustomerActPreview(myProject, actRows, 'ks3'), 'Расчёт КС-3 — ' + myProject.name)} style={btnB}>
                  <Eye size={14} />
                  📋 КС-3 (стоимость)
                </button>
              </div>
              <p style={{ color: C.textMuted, fontSize: '11px', marginTop: '10px', lineHeight: 1.4 }}>
                {actIssue || (!hasActRows
                  ? pendingInterimActRows.length
                    ? 'Работы в журнале уже есть, но подписанный промежуточный акт ещё не создан. Подрядчику или директору нужно открыть «Документы → Акты», создать и подписать промежуточный акт; после подписи КС-2 и КС-3 появятся здесь.'
                    : 'Подтверждённых работ для расчёта пока нет.'
                  : excludedActCount ? 'Частичный расчёт: исключены несвязанные работы (' + excludedActCount + '). Допработы учитываются только после выполнения и приёмки. Подписанные акты доступны в документах.' : 'Предварительный расчёт по полному подтверждённому журналу. Допработы учитываются только после выполнения и приёмки. Подписанные акты доступны в документах.')}
              </p>
            </div>

            <section id="customer-journal" tabIndex={-1} aria-label="Фото и журнал">
            <div style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>📷 Фото-отчёт</b>
              {(() => {
                if (progressUnavailable) return <p>{progressUnavailable}</p>;
                const photos = confirmedJournal.filter((entry) => entry.photoUrl).slice(0, 12);
                if (photos.length === 0) {
                  return <p style={{ color: C.textMuted, fontSize: '12px' }}>Подрядчик пока не загружал фото работ.</p>;
                }
                return (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(80px,1fr))', gap: '6px' }}>
                    {photos.map(entry => (
                      <WorkJournalPhotos key={entry.id} urls={entry.photoUrl} fileSrc={fileSrc}
                        onOpen={setShowPhotoModal} gallery title={[entry.description, entry.date && companyStamp(entry.date, businessZone)].filter(Boolean).join(' · ')}/>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>
                📖 Журнал производства работ (последние 10)
              </b>
              {confirmedJournal
                .slice(0, 10)
                .map((entry) => (
                  <div key={entry.id} style={{ padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
                    <b style={{ fontSize: '12px', color: C.text }}>
                      {entry.description}
                      {entry.unexpectedWorkId ? (
                        <span title="Допработа" style={{ marginLeft: '4px' }}>
                          🆕
                        </span>
                      ) : null}
                      {entry.hiddenWork ? (
                        <span title="Скрытая работа" style={{ marginLeft: '4px' }}>
                          🔒
                        </span>
                      ) : null}
                    </b>
                    <p style={{ color: C.textSec, margin: '2px 0', fontSize: '11px' }}>
                      {[entry.date && companyStamp(entry.date, businessZone), entry.status].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                ))}
              {confirmedJournal.length === 0 && (
                <p style={{ color: C.textMuted, fontSize: '12px' }}>{progressUnavailable || 'Записей нет'}</p>
              )}
            </div>

            </section>

            <div id="customer-documents" tabIndex={-1}>
              <CustomerDocuments project={myProject} user={user} documents={projectDocuments} letters={projectLetters}
                loadState={customerRecordsLoadState} refresh={refreshData} fileSrc={fileSrc} C={C} card={card} btnG={btnG} />
            </div>
            <div id="customer-warranty" tabIndex={-1}>
              <CustomerWarranty key={`${user.id}:${myProject.companyId ?? myProject.company_id}:${myProject.id}`} project={myProject} user={user}
                records={warrantyDefects} loadState={customerRecordsLoadState} refresh={refreshData} fileSrc={fileSrc}
                C={C} card={card} inp={inp} btnB={btnB} btnG={btnG} />
            </div>
            <div id="customer-remarks" tabIndex={-1} style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              {notices.backToNotice('customer-remarks')}
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>⚠️ Мои замечания подрядчику</b>
              {selectedRemark && <RemarkCard remark={selectedRemark} C={C} selected />}
              <textarea id="client_remark" placeholder="Опишите замечание..." style={{ ...inp, height: '70px' }} />
              <SubmitButton
                onClick={async () => {
                  const text = document.getElementById('client_remark').value;
                  if (!text.trim()) return;
                  await commands.run('/prescriptions', {
                    method: 'POST',
                    body: {
                      projectId: myProject.id,
                      projectName: myProject.name,
                      violation: text,
                      priority: 'Замечание заказчика',
                      issuedBy: user.name,
                      issuedByRole: 'Заказчик',
                      status: 'Открыто',
                    },
                    onSuccess: () => {
                      const input = document.getElementById('client_remark');
                      if (input && input.value === text) input.value = '';
                    },
                  });
                }}
                disabled={commands.blocked}
                style={btnO}
              >
                <Plus size={14} />
                Отправить
              </SubmitButton>
              <div style={{ marginTop: '12px' }}>
                {visibleRemarks.map(remark => <RemarkCard key={remark.id} remark={remark} C={C} />)}
              </div>
            </div>

            <section id="customer-settlement" tabIndex={-1} aria-label="Расчёты и платежи">
            <CustomerSettlementPanel key={['settlement', user.id, myProject.companyId ?? myProject.company_id, myProject.id].join(':')}
              project={myProject} C={C} card={card} btnG={btnG} showPreview={showPreview} />

            <div style={{ ...card, padding: '20px', marginBottom: '16px' }}>
              <b style={{ color: C.text, fontSize: '14px', display: 'block', marginBottom: '12px' }}>💰 Платежи по объекту</b>
              <CustomerPayments key={[user.id, myProject.companyId ?? myProject.company_id, myProject.id].join(':')}
                C={C} issue={recordLoadIssue(customerRecordsLoadState, 'payments', myProject, user)}
                payments={(projectPayments || []).filter(row => customerProjectRecord(row, myProject))}
                budget={budgetShown} budgetLabel={budgetLabel} />
            </div>
            </section>
            <button type="button" style={{ ...btnG, minHeight: 44, marginTop: 12 }}
              aria-controls="customer-menu" onClick={() => openWorkSection('customer-menu')}>К меню</button>

          </div>
        )}
      </div>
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
