import RussianPeriodField from './common/RussianPeriodField';
import {isNpd} from '../features/payments/NpdReceipt';
import RegistryExcel from './RegistryExcel';
import ToolDeductionPanel from './ToolDeductionPanel';
import { isSettlementAct, actRetention, actToolDeduction, isDraftAct, isConfirmedDebtAct, actRemaining, actOperationalRemaining } from '../utils/actSettlement';
import { performerDebtRemainder } from '../utils/performerDebt';
import PerformerRetentionPanel from './PerformerRetentionPanel';
import React, { useMemo, useState } from 'react';
import { CheckCircle2, CreditCard, FileText, Printer, Save, Search } from 'lucide-react';
import { API } from '../api';
import PerformerAdvancePanel from './PerformerAdvancePanel';
import { isSupplierLedgerPayment } from '../utils/projectPaymentUtils';
import { formatRub } from '../utils/formatMoney';
import { journalActClaims, journalActLabel, readActWriteError, settlementClaimedWorkIds } from '../utils/actedWorkJournal';
import FormErrorNotice from './common/FormErrorNotice';
import { confirmAction, promptAction } from '../utils/actionDialogs';
import { businessDate } from '../utils/moscowTime';
import './AccountingPerformerClosingPanel.css';

const toNumber = value => Number(String(value ?? 0).replace(',', '.')) || 0;
const money = value => formatRub(toNumber(value));
const safeText = value => String(value ?? '').trim();
const BUSINESS_ZONE = 'Europe/Moscow';
const monthNow = () => businessDate(new Date(), BUSINESS_ZONE).slice(0, 7);
export const workBusinessDate = value => businessDate(value, BUSINESS_ZONE) || safeText(value).split('T')[0];
const dateOnly = value => workBusinessDate(value);
const monthOf = value => dateOnly(value).slice(0, 7);
const workExecutionTotal = work => toNumber(work?.executionTotal ?? work?.execution_total ?? 0);
const workCustomerTotal = work => toNumber(work?.customerTotal ?? work?.customer_total ?? work?.total);
const periodStartForMonth = month => month ? month + '-01' : '';
const periodEndForMonth = month => {
  if (!month) return '';
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber) return '';
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
};

const isContractorLike = staffRow => {
  const raw = [
    staffRow?.role,
    staffRow?.employmentType,
    staffRow?.payType,
    staffRow?.contractType,
    staffRow?.specialization,
  ].map(value => safeText(value).toLowerCase()).join(' ');
  return ['суб', 'подряд', 'ип', 'ооо', 'самозан', 'бригад'].some(key => raw.includes(key));
};

// Account IDs and staff IDs may coincide. A name or an unassigned expense
// cannot establish which employee and project this settlement belongs to.
const reimbursementMatches = (expense, group) => {
  const staffId = Number(expense.employeeId);
  const companyId = Number(expense.companyId);
  const projectId = Number(expense.projectId);
  if (![staffId, companyId, projectId].every(id => Number.isSafeInteger(id) && id > 0)) return false;
  return group.rows.every(row => Number(row.masterStaffId) === staffId
    && Number(row.companyId) === companyId && Number(row.projectId) === projectId);
};

const paymentSignedAmount = payment => Number(payment?.amount || 0);
const performerPaymentNote = ({ performerName, month, workPackage }) =>
  'Выплата исполнителю: ' + performerName + ' · ' + month + (workPackage ? ' · ' + workPackage : '');
const hasStaffIdentity = group => Number.isSafeInteger(Number(group?.staffId)) && Number(group.staffId) > 0;
const lockedActStatuses = new Set(['Подписан', 'Оплачен', 'Частично оплачен', 'Оплачен частично']);
const parseIdList = value => {
  if (Array.isArray(value)) return value.map(Number).filter(Boolean);
  if (!safeText(value)) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(Number).filter(Boolean) : [];
  } catch {
    return [];
  }
};
const actWorkIds = act => parseIdList(act?.workJournalIds ?? act?.work_journal_ids);
// An act can settle a day or a shorter period within the selected month.
// Count it only once and only if all of its source rows belong to this group.
export const coversClosingRows = (act, group, start, end) => {
  if (!isSettlementAct(act)) return false;
  const ids = actWorkIds(act);
  if (ids.length) {
    const rows = new Set(group.rows.map(row => Number(row.id)));
    return ids.every(id => rows.has(id));
  }
  return dateOnly(act.periodStart) === start && dateOnly(act.periodEnd) === end;
};
const missingActWorkIds = (act, actGroup) => {
  const existing = new Set(actWorkIds(act));
  return (actGroup?.workJournalIds || []).map(Number).filter(Boolean).filter(id => !existing.has(id));
};
const canAmendAct = act => act && !lockedActStatuses.has(safeText(act.status));
const actScanUrl = act => safeText(act?.scanUrl || act?.scan_url);
const signedActRemaining = act => isConfirmedDebtAct(act) ? actRemaining(act) : 0;

const paymentStaffId = payment => Number(payment?.staffId ?? payment?.staff_id ?? payment?.performerId ?? payment?.masterId ?? payment?.master_id ?? 0);
const performerPaymentAmount = (payment, group, month) => {
  if (isSupplierLedgerPayment(payment)) return 0;
  const amount = paymentSignedAmount(payment);
  if (amount >= 0) return 0;
  if (!(group.staffId > 0) || paymentStaffId(payment) !== Number(group.staffId)) return 0;
  if (group.companyId && payment.companyId && Number(payment.companyId) !== Number(group.companyId)) return 0;
  if (safeText(payment.projectName || payment.project) !== group.project) return 0;
  const note = safeText(payment.note);
  if (!note.startsWith('Выплата исполнителю:')) return 0;
  if (!note.includes(month)) return 0;
  if (group.workPackage && safeText(payment.workPackage || payment.work_package) && safeText(payment.workPackage || payment.work_package) !== group.workPackage) return 0;
  if (group.workPackage && !safeText(payment.workPackage || payment.work_package) && !note.includes(group.workPackage)) return 0;
  return Math.abs(amount);
};

const buildPrintHtml = ({ month, rows, summary }) => {
  const title = 'Реестр закрытия исполнителей за ' + month;
  const body = rows.map((row, index) => (
    '<tr>' +
      '<td>' + (index + 1) + '</td>' +
      '<td>' + row.project + '</td>' +
      '<td>' + row.performerName + '</td>' +
      '<td>' + row.workPackage + '</td>' +
      '<td>' + row.roomName + '</td>' +
      '<td>' + row.description + '</td>' +
      '<td>' + row.quantity + ' ' + row.unit + '</td>' +
      '<td>' + money(row.unitPrice) + '</td>' +
      '<td>' + money(row.executionTotal) + '</td>' +
      '<td>' + money(row.customerTotal) + '</td>' +
    '</tr>'
  )).join('');
  return (
    '<h2 style="text-align:center">' + title + '</h2>' +
    '<p><b>Начислено:</b> ' + money(summary.accrued) +
    ' &nbsp; <b>Авансы:</b> ' + money(summary.advances) +
    ' &nbsp; <b>Удержание:</b> ' + money(summary.retention) +
    ' &nbsp; <b>Инструмент:</b> ' + money(summary.toolDeductions) +
    ' &nbsp; <b>Выплачено:</b> ' + money(summary.paid) +
    ' &nbsp; <b>К выплате:</b> ' + money(summary.payable) + '</p>' +
    '<div class="performer-closing-scroll" role="region" aria-label="Реестр работ — горизонтальная прокрутка" tabindex="0"><table class="performer-closing-table"><tr><th>N</th><th>Объект</th><th>Исполнитель</th><th>Пакет</th><th>Помещение</th><th>Работа</th><th>Объем</th><th>Цена исп.</th><th>Начислено</th><th>Заказчик</th></tr>' +
    (body || '<tr><td colspan="10" style="text-align:center;color:#777">Нет подтвержденных работ за период</td></tr>') +
    '</table></div>' +
    '<p style="margin-top:24px">Бухгалтер ____________________ / ____________________</p>' +
    '<p>Руководитель ____________________ / ____________________</p>' +
    '<p style="font-size:10px;color:#666">Ведомость сформирована из подтвержденного журнала производства работ. Удержания учитываются только по сохранённым подтверждённым суммам актов.</p>'
  );
};

export default function AccountingPerformerClosingPanel({
  onOpenContractActs,
  companyContext,
  C,
  card,
  inp,
  btnG,
  btnB,
  tbl,
  tblH,
  tblC,
  workJournal,
  staff,
  setShowPayActModal,
  accountablePayments,
  ownExpenses,
  projects,
  listSearch,
  setListSearch,
  matchSearch,
  showPreview,
  interimActs,
  contracts,
  refreshData,
  btnO,
  projectPayments,
  user,
}) {
  const [month, setMonth] = useState(monthNow());
  const [projectFilter, setProjectFilter] = useState('');
  const [performerFilter, setPerformerFilter] = useState('');
  const [expandedKey, setExpandedKey] = useState('');
  const [savingKey, setSavingKey] = useState('');
  const [actionError, setActionError] = useState('');

  const periodStart = periodStartForMonth(month);
  const periodEnd = periodEndForMonth(month);

  const staffById = useMemo(() => {
    const map = {};
    (staff || []).forEach(row => { if (row.id) map[Number(row.id)] = row; });
    return map;
  }, [staff]);

  const rows = useMemo(() => {
    return (workJournal || [])
      .filter(work => work.settlementVersion !== 2)
      .filter(work => safeText(work.status) === 'Подтверждено')
      .filter(work => monthOf(work.confirmedAt || work.date) === month)
      .map(work => {
        const staffId = Number(('masterStaffId' in work ? work.masterStaffId : work.masterId) || 0);
        const staffRow = staffById[staffId] || {};
        const executionTotal = workExecutionTotal(work);
        const qty = toNumber(work.quantity);
        return {
          id: work.id,
          companyId: work.companyId,
          projectId: work.projectId,
          masterStaffId: work.masterStaffId,
          date: dateOnly(work.confirmedAt || work.date),
          project: safeText(work.project) || 'Без объекта',
          performerName: safeText(work.masterName || work.master_name || staffRow.name) || 'Без исполнителя',
          staffId,
          workPackage: safeText(work.workPackage || work.work_package) || 'Основная',
          roomName: safeText(work.roomName || work.room_name) || 'Без помещения',
          description: safeText(work.description),
          issuedSource: work.issuedSource || work.sourceType || '',
          unit: safeText(work.unit),
          quantity: qty,
          unitPrice: toNumber(work.executionPricePerUnit || work.pricePerUnit) || (qty > 0 ? executionTotal / qty : 0),
          executionTotal,
          customerTotal: workCustomerTotal(work),
          isContractor: isContractorLike(staffRow),
        };
      })
      .filter(row => row.executionTotal > 0)
      .filter(row => !projectFilter || row.project === projectFilter)
      .filter(row => !performerFilter || row.performerName === performerFilter)
      .sort((a, b) => (a.performerName + a.project + a.date).localeCompare(b.performerName + b.project + b.date));
  }, [workJournal, staffById, month, projectFilter, performerFilter]);

  const blockedRows = useMemo(() => {
    return (workJournal || [])
      .filter(work => work.settlementVersion !== 2)
      .filter(work => safeText(work.status) === 'Подтверждено')
      .filter(work => monthOf(work.confirmedAt || work.date) === month)
      .filter(work => workExecutionTotal(work) <= 0);
  }, [workJournal, month]);

  const groups = useMemo(() => {
    const byKey = {};
    rows.forEach(row => {
      const performerKey = row.staffId ? 'staff:' + row.staffId : 'row:' + row.id;
      const key = performerKey + '|' + row.project + '|' + row.workPackage;
      if (!byKey[key]) {
        byKey[key] = {
          key,
          performerName: row.performerName,
          project: row.project,
          workPackage: row.workPackage,
          staffId: row.staffId,
          companyId: row.companyId,
          isContractor: row.isContractor,
          rows: [],
          accrued: 0,
          customer: 0,
        };
      }
      byKey[key].rows.push(row);
      byKey[key].accrued += row.executionTotal;
      byKey[key].customer += row.customerTotal;
    });
    Object.values(byKey).forEach(group => {
      const matchingActs = (interimActs || []).filter(act => coversClosingRows(act, group, periodStart, periodEnd)
        && Number(act.masterId) === Number(group.staffId) && group.staffId > 0
        && (!group.companyId || !act.companyId || Number(act.companyId) === Number(group.companyId))
        && (!act.contractId || !group.contractId || Number(act.contractId) === Number(group.contractId))
        && safeText(act.project) === group.project
        && safeText(act.workPackage || 'Основная') === group.workPackage);
      const advances = matchingActs.reduce((sum, act) => sum + toNumber(act.advanceAmount), 0);
      const reimbursements = (ownExpenses || [])
        .filter(expense => monthOf(expense.date || expense.createdAt) === month)
        .filter(expense => safeText(expense.status) === 'Возмещено')
        .filter(expense => reimbursementMatches(expense, group))
        .reduce((sum, expense) => sum + toNumber(expense.amount), 0);
      const paid = matchingActs.length ? matchingActs.reduce((sum, act) => sum + toNumber(act.paidAmount), 0) : (projectPayments || [])
        .reduce((sum, payment) => sum + performerPaymentAmount(payment, group, month), 0);
      group.advances = advances;
      group.reimbursements = reimbursements;
      group.retention = matchingActs.reduce((sum, act) => sum + actRetention(act), 0);
      group.toolDeductions = matchingActs.reduce((sum, act) => sum + actToolDeduction(act), 0);
      group.paid = paid;
      group.planAmount = matchingActs.filter(isDraftAct).reduce((sum, act) => sum + toNumber(act.totalAmount), 0);
      group.payable = Math.max(0, performerDebtRemainder({
        accrued: group.accrued,
        advances: group.advances,
        retentions: group.retention + group.toolDeductions,
        payments: group.paid,
      }));
      group.margin = group.customer - group.accrued;
    });
    return Object.values(byKey).sort((a, b) => b.accrued - a.accrued);
  }, [rows, interimActs, ownExpenses, projectPayments, month, periodStart, periodEnd]);

  const visibleGroups = useMemo(() => {
    if (!listSearch || !matchSearch) return groups;
    return groups.filter(group => (
      matchSearch(listSearch, group.performerName, group.project, group.workPackage) ||
      group.rows.some(row => matchSearch(listSearch, row.roomName, row.description, row.unit))
    ));
  }, [groups, listSearch, matchSearch]);

  const performerNames = useMemo(() => [...new Set((workJournal || []).map(work => safeText(work.masterName || work.master_name)).filter(Boolean))].sort(), [workJournal]);
  const projectNames = useMemo(() => [...new Set([...(projects || []).map(project => safeText(project.name)), ...(workJournal || []).map(work => safeText(work.project))].filter(Boolean))].sort(), [projects, workJournal]);

  const summary = groups.reduce((acc, group) => {
    acc.accrued += group.accrued;
    acc.customer += group.customer;
    acc.advances += group.advances;
    acc.retention += group.retention;
    acc.toolDeductions += group.toolDeductions;
    acc.paid += group.paid;
    acc.payable += group.payable;
    acc.margin += group.margin;
    return acc;
  }, { accrued: 0, customer: 0, advances: 0, retention: 0, toolDeductions: 0, paid: 0, payable: 0, margin: 0 });

  const actGroups = useMemo(() => {
    return groups.map(group => ({
      key: group.key,
      staffId: group.staffId,
      companyId: group.companyId,
      performerName: group.performerName,
      project: group.project,
      workPackage: group.workPackage,
      workPackages: group.workPackage,
      accrued: group.accrued,
      rows: group.rows.length,
      workJournalIds: group.rows.map(row => row.id).filter(Boolean),
    }));
  }, [groups]);

  const closingActsFor = group => {
    if (!(Number(group?.staffId) > 0)) return [];
    const scoped = Array.isArray(group.rows) ? group : { ...group, rows: groups.find(item => item.key === group.key)?.rows || [] };
    return (interimActs || []).filter(act => {
      if (!coversClosingRows(act, scoped, periodStart, periodEnd)) return false;
      if (group.companyId && act.companyId && Number(act.companyId) !== Number(group.companyId)) return false;
      if (group.contractId && act.contractId && Number(act.contractId) !== Number(group.contractId)) return false;
      if (safeText(act.project) !== safeText(group.project)) return false;
      if (safeText(act.workPackage || act.work_package || 'Основная') !== safeText(group.workPackage || 'Основная')) return false;
      return Number(act.masterId) === Number(group.staffId);
    }).sort((left, right) => Number(left.id) - Number(right.id));
  };
  const actCoversPendingRows = (act, group) => {
    // actGroups stores only a numeric row count; resolve the source rows by
    // group key before checking an act period.
    const sourceGroup = Array.isArray(group?.rows)
      ? group
      : groups.find(item => item.key === group?.key) || group;
    const rows = Array.isArray(sourceGroup?.rows) ? sourceGroup.rows : [];
    const actIds = new Set(actWorkIds(act));
    if (!actIds.size) return true;
    const claimedByOtherActs = new Set(
      (interimActs || [])
        .filter(other => Number(other.id) !== Number(act.id))
        .flatMap(other => actWorkIds(other))
    );
    const start = dateOnly(act.periodStart);
    const end = dateOnly(act.periodEnd);
    return rows
      .filter(row => !actIds.has(Number(row.id)) && !claimedByOtherActs.has(Number(row.id)))
      .every(row => {
        const date = dateOnly(row.date);
        return !date || !start || !end || (date >= start && date <= end);
      });
  };
  const amendableActFor = group => closingActsFor(group)
    .find(act => canAmendAct(act) && actCoversPendingRows(act, group));
  const unclaimedWorkIds = actGroup => {
    const ids = actGroup?.workJournalIds || (Array.isArray(actGroup?.rows) ? actGroup.rows : []).map(row => row.id);
    return ids.map(Number).filter(id => id && !claimedWorkIds.has(id));
  };

  const claimedWorkIds = useMemo(() => settlementClaimedWorkIds(interimActs), [interimActs]);
  const journalClaims = useMemo(() => journalActClaims(interimActs), [interimActs]);
  const unactedGroupPayload = (actGroup, existingAct) => {
    const existingIds = new Set(actWorkIds(existingAct));
    const workJournalIds = (actGroup?.workJournalIds || []).map(Number).filter(id => (
      id && (!claimedWorkIds.has(id) || existingIds.has(id))
    ));
    const rows = (groups.find(group => group.key === actGroup?.key)?.rows || [])
      .filter(row => workJournalIds.includes(Number(row.id)));
    const totalAmount = Math.round(rows.reduce((sum, row) => sum + toNumber(row.executionTotal), 0) * 100) / 100;
    return { workJournalIds, totalAmount };
  };

  const saveClosingAct = async actGroup => {
    if (!actGroup || !actGroup.project || !periodStart || !periodEnd || savingKey) return;
    if (!hasStaffIdentity(actGroup)) {
      setActionError('Для фиксации акта свяжите аккаунт исполнителя с карточкой сотрудника в разделе «Люди → Персонал».');
      return;
    }
    const existingAct = amendableActFor(actGroup);
    const payload = unactedGroupPayload(actGroup, existingAct);
    if (existingAct) {
      const missingIds = missingActWorkIds(existingAct, { workJournalIds: payload.workJournalIds });
      if (!missingIds.length) {
        setActionError('Акт за этот месяц уже зафиксирован во вкладке «Акты».');
        return;
      }
      if (!canAmendAct(existingAct)) {
        setActionError('Акт уже подписан или оплачен. Новые работы нужно закрывать отдельным актом корректировки.');
        return;
      }
      setSavingKey(actGroup.key);
      try {
        const response = await fetch(API + '/interim-acts/' + existingAct.id, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            totalAmount: payload.totalAmount,
            workJournalIds: payload.workJournalIds,
          }),
        });
        if (!response.ok) throw new Error(await readActWriteError(response, 'Не удалось дополнить акт'));
        await refreshData?.('accounting', {afterWrite: true});
      } catch (error) {
        setActionError('Не удалось дополнить акт: ' + (error?.message || error));
      } finally {
        setSavingKey('');
      }
      return;
    }
    if (!payload.workJournalIds.length) {
      setActionError('Все подтверждённые работы этой группы уже включены в акт.');
      return;
    }
    setSavingKey(actGroup.key);
    try {
      const contract = (contracts || []).find(item =>
        Number(item.masterId) === Number(actGroup.staffId) &&
        safeText(item.project) === safeText(actGroup.project) &&
        safeText(item.status) !== 'Аннулирован'
      );
      const response = await fetch(API + '/interim-acts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          masterId: Number(actGroup.staffId),
          masterName: actGroup.performerName,
          project: actGroup.project,
          workPackage: actGroup.workPackage || 'Основная',
          periodStart,
          periodEnd,
          totalAmount: payload.totalAmount,
          paidAmount: 0,
          contractId: contract ? contract.id : null,
          workJournalIds: payload.workJournalIds,
        }),
      });
      if (!response.ok) throw new Error(await readActWriteError(response, 'Не удалось зафиксировать акт'));
      await refreshData?.('accounting', {afterWrite: true});
    } catch (error) {
      setActionError('Не удалось зафиксировать акт: ' + (error?.message || error));
    } finally {
      setSavingKey('');
    }
  };

  const saveAllClosingActs = async () => {
    const unsaved = actGroups.filter(group => {
      if (!hasStaffIdentity(group)) return false;
      const act = amendableActFor(group);
      const payload = unactedGroupPayload(group, act);
      if (!act) return payload.workJournalIds.length > 0;
      return missingActWorkIds(act, { workJournalIds: payload.workJournalIds }).length > 0;
    });
    for (const group of unsaved) {
      await saveClosingAct(group);
    }
  };

  const payPerformerGroup = async group => {
    if (!group?.project || group.payable <= 0 || !hasStaffIdentity(group)) return;
    const acts = closingActsFor(group);
    if (!acts.length) {
      setActionError('Сначала зафиксируйте акт по подтверждённым работам. Оплата без акта заблокирована.');
      return;
    }
    const signedPayable = acts.find(act => signedActRemaining(act) > 0 && actScanUrl(act));
    const signedWithoutScan = acts.find(act => signedActRemaining(act) > 0 && !actScanUrl(act));
    if (unclaimedWorkIds(group).length && !amendableActFor(group) && !signedPayable && !signedWithoutScan) {
      setActionError('Сначала сформируйте отдельный акт на работы, принятые после подписания или оплаты. Оплаченный акт не меняется.');
      return;
    }
    const unsignedOpen = acts.find(act => !isConfirmedDebtAct(act) && actOperationalRemaining(act) > 0);
    const lockedActs = acts.filter(act => lockedActStatuses.has(safeText(act.status)));
    let savedAct = signedPayable;
    if (!savedAct && signedWithoutScan) {
      setActionError('Оплата заблокирована: сначала загрузите скан подписанного бумажного акта.');
      return;
    }
    if (!savedAct && unsignedOpen && !lockedActs.length) {
      savedAct = unsignedOpen;
    }
    if (!savedAct && unsignedOpen) {
      setActionError('Сначала загрузите скан и подпишите акт №' + unsignedOpen.id + '. Оплата идёт только по подписанному акту с остатком.');
      return;
    }
    if (!savedAct) {
      setActionError('Нет акта с остатком к оплате. Оплаченный акт повторно не выплачивается.');
      return;
    }
    if (setShowPayActModal && isNpd(staffById[group.staffId])) {
      const staffRow=staffById[group.staffId];
      setShowPayActModal({...savedAct,employmentType:staffRow.employmentType,role:staffRow.role});
      return;
    }
    const actRemainder = isConfirmedDebtAct(savedAct) ? signedActRemaining(savedAct) : actOperationalRemaining(savedAct);
    const defaultAmount = Math.round(Math.min(group.payable, actRemainder) * 100) / 100;
    const answer = await promptAction({
      title: 'Выплата исполнителю',
      message: 'Сумма выплаты исполнителю ' + group.performerName + ' за ' + month,
      submitLabel: 'Провести',
      fields: [{ name: 'amount', label: 'Сумма', defaultValue: String(defaultAmount), required: true }],
    });
    if (!answer) return;
    const amount = toNumber(answer.amount);
    if (amount <= 0) return;
    if (amount > actRemainder) {
      setActionError('Сумма больше остатка выбранного акта №' + savedAct.id + '.');
      return;
    }
    if (amount > group.payable && !(await confirmAction('Сумма больше остатка к выплате. Всё равно провести?'))) return;
    try {
      const response = await fetch(API + '/interim-acts/' + savedAct.id + '/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount,
          note: performerPaymentNote({ ...group, month }) + ' · акт #' + savedAct.id,
          paidDate: new Date().toISOString().split('T')[0],
          paidBy: user?.name || '',
        }),
      });
      if (!response.ok) {
        const failed=await response.json().catch(()=>({}));
        if (response.status===422 && setShowPayActModal && String(failed.detail).includes('Чек НПД')) {
          setShowPayActModal({...savedAct,contractType:'НПД'});
          return;
        }
        throw new Error(failed.detail || 'Выплата не сохранена');
      }
      await refreshData?.('accounting', {afterWrite: true});
    } catch (error) {
      setActionError('Не удалось провести выплату: ' + (error?.message || error));
    }
  };

  const unresolvedGroups = actGroups.filter(group => !hasStaffIdentity(group));
  const canSaveMonth = actGroups.some(group => {
    if (!hasStaffIdentity(group)) return false;
    const draft = amendableActFor(group);
    const payload = unactedGroupPayload(group, draft);
    if (!draft) return payload.workJournalIds.length > 0;
    return missingActWorkIds(draft, { workJournalIds: payload.workJournalIds }).length > 0;
  });

  return (
    <div className="performer-closing">
      <FormErrorNotice message={actionError} onClose={() => setActionError('')} />
      <ToolDeductionPanel companyContext={companyContext} acts={interimActs} refreshData={refreshData} C={C} inp={inp} btnB={btnB} btnG={btnG}/>
      <PerformerRetentionPanel acts={interimActs} refreshData={refreshData} C={C} inp={inp} btnB={btnB} btnG={btnG} />
      <PerformerAdvancePanel payments={accountablePayments} acts={interimActs} refreshData={refreshData} C={C} inp={inp} btnB={btnB} btnG={btnG} />
      {(workJournal || []).some(work => work.settlementVersion === 2) && <div style={{...card, padding: 16, marginBottom: 16}}><p>Работы по договорам с учётом материалов закрываются в разделе «Акты»: там указаны принятые работы, штрафы и сумма к оплате.</p><button style={btnB} onClick={onOpenContractActs}>Открыть акты договоров</button></div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <b style={{ color: C.text, fontSize: '15px' }}>📘 Закрытие исполнителей</b>
          <p style={{ color: C.textSec, margin: '3px 0 0', fontSize: '12px' }}>Подтвержденные работы ЖПР → акт/реестр бухгалтерии → авансы, удержания, остаток к выплате.</p>
        </div>
        <div style={{alignItems:'center', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={saveAllClosingActs}
            disabled={Boolean(savingKey) || !canSaveMonth}
            style={{
              ...(btnO || btnG),
              opacity: savingKey || !canSaveMonth ? 0.55 : 1,
            }}
          >
            <Save size={14} />
            Зафиксировать месяц
          </button>
          <button
            onClick={() => showPreview && showPreview(buildPrintHtml({ month, rows, summary }), 'Реестр закрытия исполнителей — ' + month)}
            style={btnB}
          >
            <Printer size={14} />
            Печать реестра
          </button>
          <RegistryExcel style={btnB} title={'Закрытие ' + month} moneyFrom={7} disabled={!rows.length}
            columns={['Объект','Исполнитель','Раздел','Помещение','Работа','Количество','Ед.','Цена, ₽','Начислено, ₽','По договору, ₽']}
            rows={() => rows.map(r => [r.project,r.performerName,r.workPackage,r.roomName,r.description,r.quantity,r.unit,r.unitPrice,r.executionTotal,r.customerTotal])}/>
        </div>
      </div>

      <div style={{ ...card, padding: '14px', marginBottom: '14px', backgroundColor: C.bg }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '10px' }}>
          <RussianPeriodField kind="month" label="Месяц закрытия" value={month} onChange={value => { setMonth(value); setActionError(''); }} style={inp} />
          <select value={projectFilter} onChange={event => setProjectFilter(event.target.value)} style={{ ...inp, marginBottom: 0 }}>
            <option value="">Все объекты</option>
            {projectNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <select value={performerFilter} onChange={event => setPerformerFilter(event.target.value)} style={{ ...inp, marginBottom: 0 }}>
            <option value="">Все исполнители</option>
            {performerNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
            <input placeholder="Поиск по работе, помещению, исполнителю" value={listSearch} onChange={event => setListSearch(event.target.value)} style={{ ...inp, marginBottom: 0, paddingLeft: '32px' }} />
          </div>
        </div>
        {unresolvedGroups.length > 0 && (
          <p role="status" style={{color:C.warning, margin:'10px 0 0', fontSize:'12px', fontWeight:700}}>
            Не зафиксированы: {unresolvedGroups.length} групп без связанной карточки сотрудника. Начисления видны, но акт и выплата недоступны. Руководителю: в «Люди → Персонал» создайте или свяжите карточку с действующей учётной записью исполнителя по точному email.
          </p>
        )}
        {blockedRows.length > 0 && (
          <p style={{ color: C.warning, margin: '10px 0 0', fontSize: '12px', fontWeight: 700 }}>
            Не попадут в акт: {blockedRows.length} подтверждённых строк без исполнительской суммы. Строки без помещения входят в закрытие как «Без помещения».
          </p>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px', marginBottom: '14px' }}>
        <div style={{ ...card, padding: '12px', backgroundColor: C.bg }}><p style={{ color: C.textSec, margin: '0 0 4px', fontSize: '11px' }}>Исполнителей/пакетов</p><b style={{ color: C.text }}>{groups.length}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.successLight }}><p style={{ color: C.success, margin: '0 0 4px', fontSize: '11px' }}>Начислено</p><b style={{ color: C.success }}>{money(summary.accrued)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.warningLight }}><p style={{ color: C.warning, margin: '0 0 4px', fontSize: '11px' }}>Зачтённые зарплатные авансы</p><b style={{ color: C.warning }}>{money(summary.advances)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.warningLight }}><p style={{ color: C.warning, margin: '0 0 4px', fontSize: '11px' }}>Гарантийное удержание</p><b style={{ color: C.warning }}>{money(summary.retention)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.bg }}><p style={{ color: C.textSec, margin: '0 0 4px', fontSize: '11px' }}>Уже выплачено</p><b style={{ color: C.text }}>{money(summary.paid)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: C.infoLight }}><p style={{ color: C.info, margin: '0 0 4px', fontSize: '11px' }}>К выплате</p><b style={{ color: C.info }}>{money(summary.payable)}</b></div>
        <div style={{ ...card, padding: '12px', backgroundColor: summary.margin >= 0 ? C.successLight : C.dangerLight }}><p style={{ color: summary.margin >= 0 ? C.success : C.danger, margin: '0 0 4px', fontSize: '11px' }}>Разница заказчик/исполнитель</p><b style={{ color: summary.margin >= 0 ? C.success : C.danger }}>{money(summary.margin)}</b></div>
      </div>

      {visibleGroups.length === 0 ? (
        <div style={{ ...card, padding: '28px', textAlign: 'center', color: C.textMuted }}>
          Подтвержденных работ за выбранный период нет.
        </div>
      ) : (
        visibleGroups.map(group => {
          const open = expandedKey === group.key;
          const actGroup = actGroups.find(item => item.key === group.key);
          const groupActs = closingActsFor(group);
          const draftAct = amendableActFor(group);
          const missingIds = unclaimedWorkIds(actGroup);
          const draftMissingIds = draftAct
            ? missingActWorkIds(draftAct, unactedGroupPayload(actGroup, draftAct))
            : [];
          return (
            <div key={group.key} style={{ ...card, padding: 0, marginBottom: '10px', overflow: 'hidden', borderLeft: '3px solid ' + (group.payable > 0 ? C.accent : C.success) }}>
              <div
                onClick={() => setExpandedKey(open ? '' : group.key)}
                className="performer-closing-card-grid"
                style={{ padding: '14px', gap: '10px', alignItems: 'center', cursor: 'pointer' }}
              >
                <div>
                  <b style={{ color: C.text, fontSize: '14px' }}>{group.performerName}</b>
                  <p style={{ color: C.textSec, margin: '2px 0 0', fontSize: '11px' }}>{group.project} · {group.workPackage} · {group.rows.length} строк</p>
                  {!hasStaffIdentity(group) && <small style={{color:C.warning}}>Нет связи с сотрудником</small>}
                </div>
                <div><p style={{ color: C.textMuted, margin: 0, fontSize: '10px' }}>Начислено</p><b style={{ color: C.success }}>{money(group.accrued)}</b></div>
                <div><p style={{ color: C.textMuted, margin: 0, fontSize: '10px' }}>Авансы</p><b style={{ color: C.warning }}>{money(group.advances)}</b></div>
                <div><p>Инструмент: {money(group.toolDeductions)}</p><p style={{ color: C.textMuted, margin: 0, fontSize: '10px' }}>Удержание</p><b style={{ color: C.warning }}>{money(group.retention)}</b></div>
                <div><p style={{ color: C.textMuted, margin: 0, fontSize: '10px' }}>Выплачено / остаток</p><b style={{ color: C.info }}><span className="performer-closing-money">{money(group.paid)}</span> / <span className="performer-closing-money">{money(group.payable)}</span></b></div>
                <div className="performer-closing-card-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    onClick={event => {
                      event.stopPropagation();
                      payPerformerGroup(group);
                    }}
                    disabled={group.payable <= 0 || !hasStaffIdentity(group)}
                    style={{ ...(btnO || btnG), padding: '6px 10px', fontSize: '11px', opacity: group.payable > 0 && hasStaffIdentity(group) ? 1 : 0.55 }}
                  >
                    <CreditCard size={12} />
                    Выплатить
                  </button>
                  {groupActs.length > 0 && !missingIds.length && !draftMissingIds.length ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: C.success, fontSize: '11px', fontWeight: 700 }}>
                      <CheckCircle2 size={13} />
                      {groupActs.map(act => 'акт №' + act.id).join(', ')}
                    </span>
                  ) : (
                    <button
                      onClick={event => {
                        event.stopPropagation();
                        saveClosingAct(actGroup);
                      }}
                      disabled={savingKey === actGroup?.key || !hasStaffIdentity(group)}
                      style={{ ...(btnO || btnG), padding: '6px 10px', fontSize: '11px', opacity: savingKey === actGroup?.key || !hasStaffIdentity(group) ? 0.55 : 1 }}
                    >
                      <Save size={12} />
                      {draftAct ? 'Дополнить' : 'Сохранить'}
                    </button>
                  )}
                  <button
                    onClick={event => {
                      event.stopPropagation();
                      showPreview && showPreview(buildPrintHtml({ month, rows: group.rows, summary: group }), 'Закрытие — ' + group.performerName + ' — ' + group.project);
                    }}
                    style={{ ...btnG, padding: '6px 10px', fontSize: '11px' }}
                  >
                    <FileText size={12} />
                    Акт
                  </button>
                </div>
              </div>
              {open && (
                <div style={{ padding: '0 14px 14px' }}>
                  {group.reimbursements > 0 && <p style={{ color: C.textMuted, margin: '0 0 8px', fontSize: '11px' }}>Возмещенные траты за период: {money(group.reimbursements)}. Они показаны для сверки, но не уменьшают сумму акта.</p>}
                  <div className="performer-closing-scroll" role="region" aria-label="Работы исполнителя — горизонтальная прокрутка" tabIndex={0}>
                    <table className="performer-closing-table" style={tbl}>
                      <thead>
                        <tr>
                          <th style={tblH}>Дата</th>
                          <th style={tblH}>Помещение</th>
                          <th style={tblH}>Работа</th>
                          <th style={tblH}>Объем</th>
                          <th style={tblH}>Цена исп.</th>
                          <th style={tblH}>Начислено</th>
                          <th style={tblH}>Заказчик</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.rows.map(row => (
                          <tr key={row.id}>
                            <td style={tblC}>{row.date || '—'}</td>
                            <td style={tblC}>{row.roomName}</td>
                            <td style={tblC}>
                              {row.description}{row.issuedSource === 'manual' ? ' · вне сметы' : ''}
                              {journalClaims.get(Number(row.id)) && (
                                <span style={{ display: 'block', color: C.accent, fontSize: '10px', fontWeight: 700 }}>
                                  {journalActLabel(journalClaims.get(Number(row.id)))}
                                </span>
                              )}
                            </td>
                            <td style={tblC}>{row.quantity + ' ' + row.unit}</td>
                            <td style={tblC}>{money(row.unitPrice)}</td>
                            <td style={{ ...tblC, color: C.success, fontWeight: 700 }}>{money(row.executionTotal)}</td>
                            <td style={tblC}>{money(row.customerTotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
