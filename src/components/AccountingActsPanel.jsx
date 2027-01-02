import {RecordFocus} from '../features/navigation/RecordFocus';
import {actSearchTarget} from '../features/accounting/accountingTabs';
import {positiveStoredId} from '../features/estimates/projectEstimateOwnership';
import { checkedWrite } from '../utils/checkedWrite';
import SubmitButton from './common/SubmitButton';
import RegistryExcel from './RegistryExcel';
import { actRemaining, actAdvance, actRetention, actToolDeduction, isDailyReport, isDraftAct, isReviewedAct, actPlanAmount, actLabel, actRegistryRow, canSignAct } from '../utils/actSettlement';
import {brigadeBalance, balanceMoney} from './brigadeBalance';
import React from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  DollarSign,
  Eye,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { API } from '../api';
import ContractSettlementPanel from '../features/work-material-accounting/ContractSettlementPanel';
import { formatRuDate } from '../utils/ruDate';
import { formatRub } from '../utils/formatMoney';
import { journalActClaims, journalActLabel, isCancelledAct, parseActWorkIds } from '../utils/actedWorkJournal';
import FormErrorNotice from './common/FormErrorNotice';

function actPeriod(act) {
  const start = formatRuDate(act.periodStart);
  const end = formatRuDate(act.periodEnd);
  if (start && end) return start === end ? start : start + ' — ' + end;
  if (start) return 'с ' + start;
  if (end) return 'по ' + end;
  return 'период не указан';
}

export default function AccountingActsPanel({
  companyContext, user,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnR,
  badge,
  listSearch,
  setListSearch,
  matchSearch,
  workJournal,
  unexpectedWorksList,
  isApprovedEstimateChangeStatus,
  expandedProject,
  setExpandedProject,
  expandedActDate,
  setExpandedActDate,
  fmtMeasure,
  showForm,
  setShowForm,
  isFinanceRole,
  newAct,
  setNewAct,
  masterProfiles,
  staff,
  projects,
  estimatesList,
  createInterimAct,
  interimActs,
  showPreview,
  buildActContent,
  fileSrc,
  uploadPhoto,
  refreshData,
  setShowPayActModal,
  deleteInterimAct,
  brigadeContracts,
  buildBrigadeActContent,
}) {
  const [settlementContract, setSettlementContract] = React.useState(null);
  const [actionError, setActionError] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const isFinanceUser = typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole);
  const filteredInterimActs = (interimActs || []).filter(act => {
    if (!matchSearch(listSearch, act.masterName, act.project)) return false;
    if (statusFilter === 'all') return true;
    if (statusFilter === 'draft') return isDraftAct(act);
    if (statusFilter === 'reviewed') return isReviewedAct(act);
    if (statusFilter === 'signed') return String(act.status || '') === 'Подписан';
    if (statusFilter === 'paid') return ['Оплачен', 'Частично оплачен', 'Оплачен частично'].includes(String(act.status || ''));
    return String(act.status || '') === statusFilter;
  });
  const [intent, clearIntent] = React.useContext(RecordFocus);
  const [highlighted, setHighlighted] = React.useState(null);
  const focus = actSearchTarget(intent, user, companyContext);
  const pending = focus && intent.userId === user.id && intent.role === user.role;
  const target = pending && (interimActs || []).find(act => positiveStoredId(act.id) === focus.id
    && positiveStoredId(act.companyId ?? act.company_id) === focus.companyId);
  const targetRef = React.useRef(null);
  React.useLayoutEffect(() => {
    if (intent?.recordType !== 'interim_act') return;
    if (!pending) {
      clearIntent?.(null);
      return;
    }
    // Keep a settlement form open until the user returns to the registry.
    if (settlementContract || !target) return;
    if (listSearch || statusFilter !== 'all') {
      if (listSearch) setListSearch('');
      setStatusFilter('all');
      return;
    }
    if (!targetRef.current) return;
    targetRef.current.focus({preventScroll:true});
    setHighlighted(target);
    targetRef.current.scrollIntoView?.({block:'center'});
    clearIntent?.(null);
  }, [intent, clearIntent, pending, target, settlementContract, listSearch, setListSearch, statusFilter]);
  const journalClaims = journalActClaims(interimActs);
  const workPayTotal = (work) => Number(work.executionTotal ?? work.execution_total ?? 0);
  // Only an explicit empty list on a loaded, confirmed estimate row is evidence of missing usage.
  const emptyUsage = new Set();
  for (const work of workJournal || []) {
    if (work.status !== 'Подтверждено' || !(Number(work.estimateId) > 0) || !(Number(work.companyId) > 0)) continue;
    const usage = work.materialsUsed;
    if (usage === null || (Array.isArray(usage) && usage.length === 0) ||
        (typeof usage === 'string' && /^\s*\[\s*\]\s*$/.test(usage))) {
      emptyUsage.add(work.companyId + ':' + work.id);
    }
  }
  const actPackageOptions = Array.from(new Set([
    ...((estimatesList || [])
      .filter(est => !newAct.project || est.projectName === newAct.project || est.project_name === newAct.project)
      .map(est => est.workPackage || est.work_package)
      .filter(Boolean)),
    ...((workJournal || [])
      .filter(work => !newAct.project || work.project === newAct.project)
      .map(work => work.workPackage || work.work_package)
      .filter(Boolean)),
  ])).sort();

  const allWorks = [
    ...((workJournal || []).filter(work => work.status === 'Подтверждено').map(work => ({ ...work, _kind: 'journal' }))),
    ...((unexpectedWorksList || [])
      .filter(work => isApprovedEstimateChangeStatus(work.status))
      .map(work => ({
        id: 'unx-' + work.id,
        description: work.description,
        project: work.projectName,
        masterName: work.addedBy,
        total: work.total,
        quantity: work.deltaQuantity || work.quantity,
        unit: work.unit,
        date: work.approvedAt || work.createdAt,
        _kind: 'estimate_change',
      }))),
  ].filter(work => matchSearch(listSearch, work.description, work.masterName, work.project));

  const worksByProject = allWorks.reduce((acc, work) => {
    const projectName = work.project || 'Без объекта';
    if (!acc[projectName]) acc[projectName] = { works: [], total: 0, estimateChangesTotal: 0 };
    acc[projectName].works.push(work);
    acc[projectName].total += work._kind === 'journal' ? workPayTotal(work) : Number(work.total || 0);
    if (work._kind === 'estimate_change') acc[projectName].estimateChangesTotal += Number(work.total || 0);
    return acc;
  }, {});

  const brigadeContractsWithDone = (brigadeContracts || []).filter(contract => matchSearch(listSearch, contract.brigadeName, contract.projectName) && (contract.settlementVersion === 2 || Number(contract.doneAmount || 0) > 0));
  const brigadeByProject = brigadeContractsWithDone.reduce((acc, contract) => {
    const projectName = contract.projectName || 'Без объекта';
    if (!acc[projectName]) acc[projectName] = [];
    acc[projectName].push(contract);
    return acc;
  }, {});

  if (settlementContract) return <div>
    {pending && <p role="status">Чтобы перейти к найденному акту, вернитесь в «Все акты».</p>}
    <button style={btnO} onClick={() => setSettlementContract(null)}>← Все акты</button><ContractSettlementPanel contract={settlementContract} {...{companyContext, user, C, showPreview}} onChanged={refreshData} /></div>;
  return (
    <div>
      {pending && !target && <p role="status">
        Акт не найден в загруженном списке. Повторите поиск после обновления.
        <button type="button" onClick={() => clearIntent?.(null)} style={btnG}>Закрыть</button>
      </p>}
      <FormErrorNotice message={actionError} onClose={() => setActionError('')} />
      <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.bg }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <b style={{ color: C.text, fontSize: '14px' }}>🏗 Производство работ по объектам</b>
          <span style={{ color: C.textSec, fontSize: '11px' }}>Открой объект → увидишь все акты по дням</span>
        </div>
        <div style={{ position: 'relative', marginBottom: '10px' }}>
          <Search size={13} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
          <input
            placeholder='🔍 Поиск работы, мастера, объекта'
            value={listSearch}
            onChange={event => setListSearch(event.target.value)}
            style={{ ...inp, marginBottom: 0, paddingLeft: '30px', fontSize: '12px', padding: '6px 8px 6px 30px' }}
          />
        </div>
        {allWorks.length === 0 ? (
          <p style={{ color: C.textMuted, textAlign: 'center', padding: '20px', fontSize: '12px' }}>
            Работ ещё нет. После подтверждения мастером и приёма прорабом — появятся здесь.
          </p>
        ) : (
          Object.keys(worksByProject).sort().map(projectName => {
            const group = worksByProject[projectName];
            const isProjectOpen = expandedProject === 'act-' + projectName;
            const worksByDate = group.works.reduce((acc, work) => {
              const dateKey = String(work.date || work.confirmedAt || '').split('T')[0] || 'Без даты';
              if (!acc[dateKey]) acc[dateKey] = [];
              acc[dateKey].push(work);
              return acc;
            }, {});
            const dates = Object.keys(worksByDate).sort((a, b) => b.localeCompare(a));
            return (
              <div key={projectName} style={{ ...card, marginBottom: '8px', backgroundColor: C.bgWhite, borderLeft: '3px solid ' + C.accent }}>
                <button type="button" aria-expanded={isProjectOpen}
                  style={{ width: '100%', minHeight: 44, background: 'transparent', textAlign: 'left', font: 'inherit', border: 0, padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', flexWrap: 'wrap', gap: '8px' }}
                  onClick={() => setExpandedProject(isProjectOpen ? null : 'act-' + projectName)}
                >
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <b style={{ color: C.text, fontSize: '14px' }}>🏗 {projectName}</b>
                    <span style={{ display: 'block', color: C.textSec, margin: '2px 0', fontSize: '11px' }}>
                      {group.works.length + ' работ · ' + dates.length + ' дн.'}
                      {group.estimateChangesTotal > 0 ? ' · 🆕 ' + formatRub(group.estimateChangesTotal) + ' непредв.' : ''}
                    </span>
                  </span>
                  <span style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <b style={{ color: C.success, fontSize: '15px' }}>{formatRub(group.total)}</b>
                    {isProjectOpen ? <ChevronUp size={14} color={C.textMuted} /> : <ChevronDown size={14} color={C.textMuted} />}
                  </span>
                </button>
                {isProjectOpen && (
                  <div style={{ borderTop: '1px solid ' + C.border }}>
                    {dates.map(date => {
                      const dayWorks = worksByDate[date];
                      const daySum = dayWorks.reduce((sum, work) => sum + (work._kind === 'journal' ? workPayTotal(work) : Number(work.total || 0)), 0);
                      const isDateOpen = expandedActDate === projectName + '_' + date;
                      const worksByMaster = dayWorks.reduce((acc, work) => {
                        const masterName = work.masterName || '—';
                        if (!acc[masterName]) acc[masterName] = [];
                        acc[masterName].push(work);
                        return acc;
                      }, {});
                      const masters = Object.keys(worksByMaster).sort();
                      return (
                        <div key={date} style={{ borderBottom: '1px solid ' + C.border }}>
                          <button type="button" aria-expanded={isDateOpen}
                            style={{ width: '100%', minHeight: 44, padding: '8px 12px', border: 0, background: 'transparent', font: 'inherit', display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
                            onClick={() => setExpandedActDate(isDateOpen ? null : projectName + '_' + date)}
                          >
                            <span style={{ color: C.text, fontSize: '12px', fontWeight: '600' }}>{formatRuDate(date) || 'Без даты'}</span>
                            <span style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                              <span style={{ color: C.textSec, fontSize: '11px' }}>{dayWorks.length + ' · ' + masters.length + ' маст.'}</span>
                              <b style={{ color: C.success, fontSize: '12px' }}>{formatRub(daySum)}</b>
                              {isDateOpen ? <ChevronUp size={12} color={C.textMuted} /> : <ChevronDown size={12} color={C.textMuted} />}
                            </span>
                          </button>
                          {isDateOpen && (
                            <div style={{ padding: '0 14px 8px 34px', backgroundColor: C.bg }}>
                              {masters.map(masterName => (
                                <div key={masterName} style={{ marginBottom: '4px' }}>
                                  <span style={{ color: C.accent, fontSize: '11px', fontWeight: '700' }}>👷 {masterName}</span>
                                  {worksByMaster[masterName].map(work => (
                                    <div
                                      key={work.id}
                                      style={{ padding: '4px 0 4px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', fontSize: '11px', borderBottom: '1px dashed ' + C.border }}
                                    >
                                      <div style={{ flex: 1, minWidth: 0 }}>
                                        <span style={{ color: C.text }}>{work.description}</span>
                                        {work._kind === 'estimate_change' && <span style={{ marginLeft: '4px', color: C.warning, fontSize: '10px' }}>🆕 непредв.</span>}
                                        {work._kind === 'journal' && journalClaims.get(Number(work.id)) && (
                                          <span style={{ marginLeft: '4px', color: C.accent, fontSize: '10px', fontWeight: 700 }}>
                                            {journalActLabel(journalClaims.get(Number(work.id)))}
                                          </span>
                                        )}
                                        <span style={{ color: C.textMuted, marginLeft: '4px' }}>{fmtMeasure(work.quantity, work.unit)}</span>
                                      </div>
                                      <b style={{ color: C.text, whiteSpace: 'nowrap' }}>{formatRub(work._kind === 'journal' ? workPayTotal(work) : Number(work.total || 0))}</b>
                                    </div>
                                  ))}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
        <b style={{ color: C.text, fontSize: '15px', fontWeight: '700' }}>📄 Акты и дневные отчёты</b>
        <select aria-label="Фильтр статуса акта" value={statusFilter} onChange={event => setStatusFilter(event.target.value)} style={{ ...inp, marginBottom: 0, width: 'auto', padding: '5px 8px', fontSize: '12px' }}>
          <option value="all">Все статусы</option>
          <option value="draft">Черновик</option>
          <option value="reviewed">Проверен</option>
          <option value="signed">Подписан</option>
          <option value="paid">Оплачен</option>
        </select>
        {isFinanceUser && <RegistryExcel style={btnO} title="Акты" moneyFrom={7} disabled={!filteredInterimActs.length}
          columns={['Документ','Объект','Исполнитель','Раздел','Начало','Окончание','Статус','Начислено, ₽','Оплачено, ₽','Аванс, ₽','Удержание, ₽','Инструмент, ₽','Остаток, ₽','Справочно, ₽']}
          rows={() => filteredInterimActs.map(actRegistryRow)}/>}
        {isFinanceUser && (
          <button onClick={() => setShowForm(!showForm)} style={btnO}>
            <Plus size={14} />
            Сформировать акт
          </button>
        )}
      </div>
      {showForm && (
        <div style={{ ...card, padding: '20px', marginBottom: '16px' }}>
          <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <select
              value={newAct.masterId}
              onChange={event => {
                const profile = (masterProfiles || []).find(item => item.userId === Number(event.target.value));
                const staffRow = (staff || []).find(item => item.id === Number(event.target.value));
                setNewAct({
                  ...newAct,
                  masterId: event.target.value,
                  masterName: profile ? profile.fullName : (staffRow ? staffRow.name : ''),
                });
              }}
              style={{ ...inp, marginBottom: 0 }}
            >
              <option value="">Выберите исполнителя *</option>
              {[
                { label: '👷 Мастера и субподрядчики', roles: ['мастер', 'субподрядчик', 'бригадир'] },
                { label: '🏢 Юр.лица (ИП/ООО)', roles: ['организация', 'ип', 'ооо'] },
              ].map(group => {
                const items = (staff || []).filter(item => group.roles.includes(String(item.role || '').toLowerCase()));
                if (items.length === 0) return null;
                return (
                  <optgroup key={group.label} label={group.label}>
                    {items.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.name + (item.specialization ? ' · ' + item.specialization : '')}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
            <select value={newAct.project} onChange={event => setNewAct({ ...newAct, project: event.target.value, workPackage: '' })} style={{ ...inp, marginBottom: 0 }}>
              <option value="">Объект *</option>
              {(projects || []).map(project => <option key={project.id} value={project.name}>{project.name}</option>)}
            </select>
            <select value={newAct.workPackage || ''} onChange={event => setNewAct({ ...newAct, workPackage: event.target.value })} style={{ ...inp, marginBottom: 0 }}>
              <option value="">Все разделы</option>
              {actPackageOptions.map(pkg => <option key={pkg} value={pkg}>{pkg}</option>)}
            </select>
            <label className="form-date"><span>Период с · дд.мм.гггг</span><input type="date" lang="ru" title="Период с · дд.мм.гггг" aria-label="Период с" placeholder="Период с *" value={newAct.periodStart} disabled={Boolean(newAct.allPeriod)} onChange={event => setNewAct({ ...newAct, periodStart: event.target.value })} style={{ ...inp, marginBottom: 0, opacity: newAct.allPeriod ? 0.55 : 1 }} /></label>
            <label className="form-date"><span>Период по · дд.мм.гггг</span><input type="date" lang="ru" title="Период по · дд.мм.гггг" aria-label="Период по" placeholder="Период по *" value={newAct.periodEnd} disabled={Boolean(newAct.allPeriod)} onChange={event => setNewAct({ ...newAct, periodEnd: event.target.value })} style={{ ...inp, marginBottom: 0, opacity: newAct.allPeriod ? 0.55 : 1 }} /></label>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', marginTop: '12px', color: C.text, fontSize: '12px', fontWeight: 700 }}>
            <input
              type="checkbox"
              checked={Boolean(newAct.allPeriod)}
              onChange={event => setNewAct({ ...newAct, allPeriod: event.target.checked, periodStart: event.target.checked ? '' : newAct.periodStart, periodEnd: event.target.checked ? '' : newAct.periodEnd })}
            />
            За всё время работ подрядчика по объекту
          </label>
          <p style={{ color: C.textSec, margin: '8px 0 0', fontSize: '11px' }}>
            В акт попадут подтверждённые ЖПР выбранного подрядчика, которые ещё не включены в печатный акт за период.
          </p>
          <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px', marginTop: '12px' }}>
            <SubmitButton onClick={createInterimAct} style={btnO}>
              <Check size={14} />
              Создать
            </SubmitButton>
            <button onClick={() => setShowForm(false)} style={btnG}>
              <X size={14} />
              Отмена
            </button>
          </div>
        </div>
      )}
      {filteredInterimActs.map(act => {
        const paidAmount = Number(act.paidAmount || 0);
        const totalAmount = Number(act.totalAmount || 0);
        const remaining = actRemaining(act);
        const workIds = parseActWorkIds(act.workJournalIds ?? act.work_journal_ids);
        const isDailyAct = isDailyReport(act);
        const checkMaterials = isDailyAct && !isCancelledAct(act) &&
          workIds.some(id => emptyUsage.has(act.companyId + ':' + id));
        return (
          <div key={act.id} ref={act === target ? targetRef : undefined} tabIndex={-1}
            onBlur={act === highlighted ? () => setHighlighted(null) : undefined}
            style={{ ...card, ...(act === highlighted ? {outline:'3px solid #079669', outlineOffset:2} : {}), padding: '14px', marginBottom: '8px', borderLeft: '3px solid ' + (act.status === 'Оплачен' ? C.success : remaining > 0 && paidAmount > 0 ? C.warning : C.textSec) }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <b style={{ color: C.text, fontSize: '13px' }}>{actLabel(act) + ' №' + act.id + ' · ' + act.masterName}</b>
                <p style={{ color: C.textSec, margin: '2px 0', fontSize: '12px' }}>{act.project + ' · ' + (act.workPackage || 'Все разделы') + ' · ' + actPeriod(act)}</p>
                <div style={{ display: 'flex', gap: '12px', marginTop: '4px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', color: C.text }}>{(isDailyAct ? 'Стоимость работ: ' : (isDraftAct(act) || isReviewedAct(act) ? 'План: ' : 'Начислено: ')) + formatRub(isDraftAct(act) || isReviewedAct(act) ? (actPlanAmount(act) || totalAmount) : totalAmount)}</span>
                  {!isDailyAct && !isDraftAct(act) && !isReviewedAct(act) && <span style={{ fontSize: '12px', color: C.success }}>{'Оплачено: ' + formatRub(paidAmount)}</span>}
                  {!isDailyAct && actAdvance(act)>0 && <span>Зачтён аванс: {formatRub(actAdvance(act))}</span>}
                  {actRetention(act)>0 && <span> · Гарантийное удержание: {formatRub(actRetention(act))}</span>}
                  {actToolDeduction(act)>0 && <span> · Инструмент: {formatRub(actToolDeduction(act))}</span>}
                  {isDailyAct && <span style={{ fontSize: '12px', color: C.info }}>Дневной отчёт · оплата по отдельному акту</span>}
                  {(isDraftAct(act) || isReviewedAct(act)) && <span style={{ fontSize: '12px', color: C.info }}>{isDraftAct(act) ? 'Черновик · план, не подтверждённый долг' : 'Проверенный расчёт · долг ещё не подтверждён'}</span>}
                  {workIds.length > 0 && <span style={{ fontSize: '12px', color: C.accent }}>{'ЖПР: ' + workIds.length}</span>}
                  {!isDailyAct && remaining > 0 && <span style={{ fontSize: '12px', color: C.danger, fontWeight: '700', padding: '2px 8px', borderRadius: '6px', backgroundColor: C.dangerLight }}>{'⚠️ Недоплата: ' + formatRub(remaining)}</span>}
                </div>
                {checkMaterials && (
                  <p style={{ margin: '8px 0 0', padding: '10px 12px', borderRadius: '8px',
                    border: '1px solid ' + C.warningBorder, backgroundColor: C.warningLight,
                    color: C.text, fontSize: '13px', lineHeight: 1.45 }}>
                    В сметной записи не указан расход материалов. Если материалы использовали, проверьте оприходование и остаток на объекте.
                  </p>
                )}
              </div>
              <div style={{flexWrap:'wrap', display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span style={badge(act.status === 'Оплачен' ? C.success : act.status === 'Частично оплачен' ? C.warning : C.textSec, act.status === 'Оплачен' ? C.successLight : act.status === 'Частично оплачен' ? C.warningLight : C.bgGray, act.status === 'Оплачен' ? C.successBorder : act.status === 'Частично оплачен' ? C.warningBorder : C.border)}>
                  {act.status || 'Не оплачен'}
                </span>
                <button aria-label="Просмотреть документ" title="Просмотреть документ" onClick={() => showPreview(buildActContent(act), actLabel(act))} style={btnB}>
                  <Eye size={13} />
                </button>
                {isFinanceUser && !isDailyAct && (
                  act.scanUrl ? (
                    <a href={fileSrc(act.scanUrl)} target='_blank' rel='noreferrer' style={{ ...btnB, padding: '4px 8px', fontSize: '11px', textDecoration: 'none' }} title='Подписанный акт (скан)'>
                      📎
                    </a>
                  ) : (
                    <label style={{ ...btnG, padding: '4px 8px', fontSize: '11px', cursor: 'pointer', margin: 0 }} title='Загрузить скан подписанного акта'>
                      📎
                      <input
                        type='file'
                        style={{ display: 'none' }}
                        onChange={async event => {
                          const file = event.target.files[0];
                          if (!file) return;
                          const url = await uploadPhoto(file, { projectName: act.projectName || act.project, context: 'interim-acts' });
                          if (!url) return;
                          if (!await checkedWrite(API + '/interim-acts/' + act.id, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ scanUrl: url, status: 'Подписан' }),
                          })) return false;
                          await refreshData('accounting', {afterWrite: true});
                        }}
                      />
                    </label>
                  )
                )}
                {isFinanceUser && isDailyAct && (
                  <button onClick={() => setActionError('Это контрольный дневной пакет. Для оплаты сформируйте акт подрядчику за месяц, период или всё время работ.')} style={{ ...btnG, opacity: 0.65 }} title='Контрольный дневной пакет'>
                    Контроль
                  </button>
                )}
                {isFinanceUser && !isDailyAct && canSignAct(act) && act.scanUrl && (
                  <button onClick={async () => {
                    if (!await checkedWrite(API + '/interim-acts/' + act.id, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ status: 'Подписан' }),
                    })) return false;
                    await refreshData('accounting', {afterWrite: true});
                  }} style={btnO}>
                    Подписать
                  </button>
                )}
                {isFinanceUser && !isDailyAct && (
                  act.scanUrl ? (
                    <button onClick={() => setShowPayActModal(act)} style={btnO}>
                      <DollarSign size={13} />
                      Оплата
                    </button>
                  ) : (
                    <button onClick={() => setActionError('Оплата заблокирована: сначала загрузите скан подписанного бумажного акта (кнопка 📎).')} style={{ ...btnG, opacity: 0.6 }} title='Нет скана подписанного акта'>
                      <DollarSign size={13} />
                      Оплата 🔒
                    </button>
                  )
                )}
                <button aria-label="Удалить акт" title="Удалить акт" onClick={() => deleteInterimAct(act.id)} style={{ ...btnR, padding: '4px 8px' }}>
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
          </div>
        );
      })}
      {filteredInterimActs.length === 0 && (
        <p style={{ color: C.textMuted, textAlign: 'center', padding: '20px', fontSize: '12px' }}>
          Актов к оплате пока нет. Сформируйте акт за период по мастеру — стянутся подтверждённые работы.
        </p>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0 12px', flexWrap: 'wrap', gap: '8px' }}>
        <b style={{ color: C.text, fontSize: '15px', fontWeight: '700' }}>👷 Акты бригад (выполнение по смете)</b>
      </div>
      {brigadeContractsWithDone.length === 0 ? (
        <p style={{ color: C.textMuted, textAlign: 'center', padding: '20px', fontSize: '12px' }}>
          Выполненных работ по бригадам пока нет. Появятся, когда мастер отметит «Сделано» в смете объекта.
        </p>
      ) : (
        Object.keys(brigadeByProject).sort().map(projectName => (
          <div key={projectName} style={{ ...card, padding: '12px 14px', marginBottom: '8px' }}>
            <b style={{ color: C.text, fontSize: '13px', display: 'block', marginBottom: '8px' }}>🏗 {projectName}</b>
            {brigadeByProject[projectName].map(contract => {
              const {due, paid, remaining: owe, known} = brigadeBalance(contract);
              return (
                <div key={contract.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '8px 0', borderBottom: '1px solid ' + C.border, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: '12px', color: C.text }}>{contract.brigadeName}</b>
                    <span style={{ color: C.textSec, fontSize: '11px', marginLeft: '6px' }}>{contract.contractorType}</span>
                    {!known ? <p style={{fontSize: 12, color: C.textSec}}>Откройте акты для проверки расчёта</p> : <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '2px' }}>
                      <span style={{ fontSize: '11px', color: C.accent }}>{(Number(contract.settlementVersion) === 2 ? 'По актам: ' : 'К оплате: ') + balanceMoney(due)}</span>
                      <span style={{ fontSize: '11px', color: C.success }}>{'Оплачено: ' + balanceMoney(paid)}</span>
                      {owe > 0 && <span style={{ fontSize: '11px', color: C.danger, fontWeight: '700' }}>{'Остаток: ' + balanceMoney(owe)}</span>}
                      {due > 0 && owe <= 0 && <span style={{ fontSize: '11px', color: C.success, fontWeight: '700' }}>{Number(contract.settlementVersion) === 2 ? '✓ Оплачено по актам' : '✓ Оплачено'}</span>}
                    </div>}
                  </div>
                  <button onClick={() => {
                    if (contract.settlementVersion === 2) setSettlementContract(contract);
                    else showPreview(buildBrigadeActContent(contract), 'Акт бригады — ' + contract.brigadeName);
                  }} style={btnB}>
                    <Eye size={13} />
                    Акты и оплата
                  </button>
                </div>
              );
            })}
          </div>
        ))
      )}
    </div>
  );
}
