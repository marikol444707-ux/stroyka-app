import { actAdvance, actRetention, actToolDeduction, actRemaining, actPlanAmount, isDailyReport, isSettlementAct, isConfirmedDebtAct } from '../actSettlement';
import { docEsc } from '../documentFormatUtils';
import { formatMoney } from '../formatMoney';
import { actDate, actQuantity, actUnit, brigadeAmounts, lineCents } from './actAmounts';

export const buildMasterActDocContent = (act = {}, context = {}) => {
  const {
    companyRequisites = null,
    companyName = '',
    masterProfiles = [],
    workJournal = [],
    actPayments = [],
    ownExpenses = [],
    accountablePayments = [],
  } = context;
  const profile = masterProfiles.find((item) => Number(item.userId ?? item.user_id) === Number(act.masterId ?? act.master_id));
  const parseActWorkIds = (value) => {
    if (Array.isArray(value)) return value.map(Number).filter(Boolean);
    if (!value) return [];
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(Number).filter(Boolean) : [];
    } catch {
      return String(value).split(',').map((id) => Number(id.trim())).filter(Boolean);
    }
  };
  const req = companyRequisites || {};
  const companyNameDoc = req.fullName || req.shortName || companyName || '_____';
  const inPeriod = (value) => {
    if (!value) return false;
    const day = String(value).split('T')[0];
    return day >= (act.periodStart || '0000-01-01') && day <= (act.periodEnd || '9999-12-31');
  };
  const workPayUnitPrice = (work) => Number(work.executionPricePerUnit ?? work.execution_price_per_unit ?? 0) || (Number(work.executionTotal ?? work.execution_total ?? 0) / (Number(work.quantity) || 1));
  const workPayTotal = (work) => Number(work.executionTotal ?? work.execution_total ?? 0);
  const actPackage = String(act.workPackage || '').trim();
  const actWorkIds = parseActWorkIds(act.workJournalIds ?? act.work_journal_ids);
  const actWorkIdSet = new Set(actWorkIds);
  const sameCompany = item => {
    const owner = item.companyId ?? item.company_id ?? item._companyId;
    return owner == null || act.companyId == null || Number(owner) === Number(act.companyId);
  };
  const works = workJournal.filter((item) => {
    if (!sameCompany(item)) return false;
    if (actWorkIdSet.size) return actWorkIdSet.has(Number(item.id));
    return (
      Number(item.masterId ?? item.master_id) === Number(act.masterId ?? act.master_id)
      && item.project === act.project
      && item.status === 'Подтверждено'
      && inPeriod(item.confirmedAt || item.confirmed_at || item.date)
      && (!actPackage || String(item.workPackage || item.work_package || 'Основная').trim() === actPackage)
    );
  });
  const payments = actPayments.filter((item) => sameCompany(item) && Number(item.actId ?? item.act_id) === Number(act.id));
  const toolDeductions = actToolDeduction(act);
  const ownExpsReimbursed = (ownExpenses || []).filter((item) => (
    sameCompany(item) && (Number(item.employeeId ?? item.employee_id) === Number(act.masterId ?? act.master_id) || item.employeeName === act.masterName)
    && item.projectName === act.project
    && item.status === 'Возмещено'
    && inPeriod(item.date)
  ));
  const ownExpReimbSum = ownExpsReimbursed.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const advancesGiven = (accountablePayments || []).filter((item) => (
    sameCompany(item) && (Number(item.recipientId ?? item.recipient_id) === Number(act.masterId ?? act.master_id) || item.recipientName === act.masterName)
    && item.projectName === act.project
    && inPeriod(item.date)
  ));
  const advanceSum = advancesGiven.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const heading = isDailyReport(act) ? 'ДНЕВНОЙ ОТЧЁТ' : 'АКТ ВЫПОЛНЕННЫХ РАБОТ';
  let html = '<h2 style="text-align:center">' + heading + ' № ' + docEsc(act.id) + '</h2>';
  if (act.status === 'Аннулирован') html += '<p><b>Аннулирован. Оплата исключена.</b></p>';
  else if (isDailyReport(act)) html += '<p>Для проверки объёма. Оплата по отдельному акту.</p>';
  html += '<p>Заказчик: <b>' + docEsc(companyNameDoc) + '</b> | Исполнитель: <b>' + docEsc(act.masterName) + '</b></p>';
  html += '<p>Объект: <b>' + docEsc(act.project) + '</b> | Раздел: <b>' + docEsc((act.workPackage || 'Все разделы')) + '</b> | Период: ' + actDate(act.periodStart) + ' — ' + actDate(act.periodEnd) + '</p>';
  if (profile && isSettlementAct(act)) html += '<p>ИНН: ' + docEsc(profile.inn) + ' | ' + docEsc(profile.bankName) + ' | Р/с: ' + docEsc(profile.bankAccount) + '</p>';
  html += '<table><tr><th>N</th><th>Работа</th><th>Помещение</th><th>Ед.</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr>';
  works.forEach((work, index) => {
    html += '<tr><td>' + (index + 1) + '</td><td>' + docEsc(work.description) + '</td><td>' + docEsc((work.roomName || work.room_name || '—')) + '</td><td>' + docEsc(actUnit(work.unit)) + '</td><td>' + actQuantity(work.quantity) + '</td><td>' + formatMoney(workPayUnitPrice(work)) + '</td><td>' + formatMoney(workPayTotal(work)) + '</td></tr>';
  });
  const totalAmt = Number(act.totalAmount ?? act.total_amount ?? 0);
  if (!isSettlementAct(act) || !isConfirmedDebtAct(act)) {
    return html + '<tr><td colspan="6"><b>' + (isSettlementAct(act) ? 'План по черновику' : 'Стоимость работ справочно') + '</b></td><td><b>' +
      formatMoney(isSettlementAct(act) ? (actPlanAmount(act) || totalAmt) : totalAmt) + ' руб.</b></td></tr></table>';
  }
  const paidAmt = Number(act.paidAmount ?? act.paid_amount ?? 0);
  html += '<tr><td colspan="6"><b>ИТОГО начислено:</b></td><td><b>' + formatMoney(totalAmt) + ' руб.</b></td></tr>';
  if (toolDeductions > 0) html += '<tr><td colspan="6">Удержания (инструмент):</td><td style="color:red">-' + formatMoney(toolDeductions) + ' руб.</td></tr>';
  html += '<tr><td colspan="6"><b>К выплате по работам:</b></td><td><b>' + formatMoney((totalAmt - toolDeductions)) + ' руб.</b></td></tr>';
  if (payments.length > 0) {
    html += '<tr><td colspan="7"><b>История оплат по акту:</b></td></tr>';
    payments.forEach((payment) => {
      html += '<tr><td colspan="3">' + actDate(payment.date) + '</td><td colspan="2">' + docEsc(payment.paymentType) + '</td><td>' + docEsc(payment.paidBy) + '</td><td>' + formatMoney(payment.amount) + ' руб.</td></tr>';
    });
  }
  if (actAdvance(act)>0) html += '<tr><td colspan="6">Зачтён зарплатный аванс:</td><td>'+formatMoney(actAdvance(act))+' руб.</td></tr>';
  if (actRetention(act)>0) html += '<tr><td colspan="6">Гарантийное удержание:</td><td>'+formatMoney(actRetention(act))+' руб.</td></tr>';
  html += '<tr><td colspan="6">Оплачено по акту:</td><td>' + formatMoney(paidAmt) + ' руб.</td></tr>';
  html += '<tr><td colspan="6"><b>Остаток к выплате:</b></td><td><b style="color:red">' + formatMoney(actRemaining(act)) + ' руб.</b></td></tr></table>';
  if (ownExpsReimbursed.length > 0 || advancesGiven.length > 0) {
    html += '<h3 style="margin-top:18px">📒 Сопутствующие операции по сотруднику в периоде</h3>';
    html += '<p style="font-size:11px;color:#666">Не входят в сумму акта — показаны для сверки с бухгалтерией</p>';
    html += '<table><tr><th>Дата</th><th>Тип</th><th>Описание</th><th>Сумма</th></tr>';
    ownExpsReimbursed.forEach((item) => {
      html += '<tr><td>' + actDate(item.date) + '</td><td>💸 Возмещено по «Моим тратам»</td><td>' + docEsc((item.description || '')) + '</td><td>' + formatMoney(Number(item.amount || 0)) + ' руб.</td></tr>';
    });
    advancesGiven.forEach((item) => {
      html += '<tr><td>' + actDate(item.date) + '</td><td>📤 Выдано в подотчёт</td><td>' + docEsc((item.purpose || item.notes || '')) + '</td><td>' + formatMoney(Number(item.amount || 0)) + ' руб.</td></tr>';
    });
    if (ownExpReimbSum > 0) html += '<tr><td colspan="3"><b>Итого возмещено трат:</b></td><td><b>' + formatMoney(ownExpReimbSum) + ' руб.</b></td></tr>';
    if (advanceSum > 0) html += '<tr><td colspan="3"><b>Итого выдано в подотчёт:</b></td><td><b>' + formatMoney(advanceSum) + ' руб.</b></td></tr>';
    html += '</table>';
  }
  html += '<div class="signatures"><div class="sig"><div class="sig-line">Выполнил<br/>' + docEsc(act.masterName) + '</div></div><div class="sig"><div class="sig-line">Принял (прораб)</div></div><div class="sig"><div class="sig-line">' + docEsc(companyNameDoc) + '<br/>' + docEsc(req.directorName || '') + '</div></div></div>';
  return html;
};

export const buildBrigadeActDocContent = (contract = {}, context = {}) => {
  const {
    companyRequisites = null,
    companyName = '',
    allBrigadeItems = [],
  } = context;
  const items = (allBrigadeItems || []).filter((item) => Number(item.contractId) === Number(contract.id) && Number(item.doneQuantity || 0) > 0);
  const req = companyRequisites || {};
  const {payable:total} = brigadeAmounts(items);
  let html = '<h2 style="text-align:center">АКТ ВЫПОЛНЕННЫХ РАБОТ</h2>';
  html += '<p>Заказчик работ: <b>' + docEsc(req.fullName || req.shortName || companyName || contract.customerName || contract.client || 'не указан') + '</b></p>';
  html += '<p>Объект: <b>' + docEsc(contract.projectName) + '</b> | Исполнитель: <b>' + docEsc(contract.brigadeName) + '</b>' + (contract.contractorType ? ' (' + docEsc(contract.contractorType) + ')' : '') + '</p>';
  html += '<table><tr><th>№</th><th>Наименование работ</th><th>Ед.</th><th>Выполнено</th><th>Цена</th><th>Сумма</th></tr>';
  if (items.length === 0) html += '<tr><td colspan="6">Выполненных работ нет</td></tr>';
  items.forEach((item, index) => {
    const sum = lineCents(item.doneQuantity, item.priceBrigade)/100;
    html += '<tr><td>' + (index + 1) + '</td><td>' + docEsc(item.name) + '</td><td>' + docEsc(actUnit(item.unit)) + '</td><td>' + actQuantity(item.doneQuantity) + '</td><td>' + formatMoney(item.priceBrigade) + '</td><td>' + formatMoney(sum) + '</td></tr>';
  });
  html += '<tr><td colspan="5"><b>ИТОГО к оплате:</b></td><td><b>' + formatMoney(total) + ' руб.</b></td></tr></table>';
  html += '<div class="signatures"><div class="sig"><div class="sig-line">Сдал (исполнитель)<br/>' + docEsc(contract.brigadeName) + '</div></div><div class="sig"><div class="sig-line">Принял<br/>' + docEsc(req.directorName) + '</div></div></div>';
  return html;
};
