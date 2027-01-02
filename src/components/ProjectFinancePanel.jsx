import SubmitButton from './common/SubmitButton';
import { askText } from '../utils/actionDialogs';
import { confirmAction } from '../utils/actionDialogs';
import {portfolioTotals,expenseBasis} from '../utils/projectEconomyUtils';
import React, { useState } from 'react';
import { FileText, Image, Paperclip, Plus } from 'lucide-react';
import CustomerAdvanceCredit, {appliedCents,creditsOf} from '../features/payments/CustomerAdvanceCredit';
import { readRubleInput } from '../utils/paymentMoney';
import { API } from '../api';
import { commandUuid } from '../utils/commandUuid';
import { confirmedCustomerPayment, customerPaymentBody } from '../features/payments/customerPaymentRequest';
import { createAccountablePaymentForm, createManualExpenseForm } from '../features/payments/paymentInitialForms';
import { financeRowMatchesProject } from '../utils/projectEconomyUtils';
import { isDirectObjectExpense, projectPaymentSettlesDirectExpense } from '../utils/projectPaymentUtils';
import { accountableBalance, formatRub } from '../utils/formatMoney';
import { formatRuDate } from '../utils/ruDate';
import CustomerSettlementPanel, { settlementRemaining } from '../features/customer-settlement/CustomerSettlementPanel';

export default function ProjectFinancePanel({
  project,
  projectName,
  projectPayments = [],
  projectDocuments = [],
  accountablePayments = [],
  ownExpenses = [],
  manualExpenses = [],
  expenseCategories = [],
  expByCategory,
  projectPaymentInAmount,
  projectPaymentSignedAmount,
  formatSignedRub,
  user,
  C,
  card,
  btnO,
  btnB,
  btnG,
  btnR,
  inp,
  showBalanceDetails,
  setShowBalanceDetails,
  setAddExpenseProject,
  setNewManualExpense,
  setShowAccountableForm,
  setNewAccountable,
  setShowPhotoModal,
  fileSrc,
  loadAll,
  showProfit,
  canAddExpense,
}) {
  const today = () => new Date().toISOString().split('T')[0];
  const [showCustomerPaymentForm, setShowCustomerPaymentForm] = useState(false);
  const [customerPaymentForm, setCustomerPaymentForm] = useState({
    amount: '',
    date: today(),
    note: '',
  });
  const [customerPaymentError, setCustomerPaymentError] = useState('');
  const [customerPaymentBusy, setCustomerPaymentBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [serverSettlement, setServerSettlement] = useState(null);
  const [settlementTick, setSettlementTick] = useState(0);
  const refreshFinance = async () => {
    await loadAll();
    setSettlementTick(value => value + 1);
  };
  const paymentLocked = customerPaymentBusy || unconfirmed;
  const cat = expByCategory(project);

  const projectPays = projectPayments.filter(pay => financeRowMatchesProject(pay, project));
  const enteredAmount = readRubleInput(customerPaymentForm.amount);
  const similarReceipt = showCustomerPaymentForm && customerPaymentForm.date && enteredAmount > 0 &&
    projectPays.some(pay => pay.date === customerPaymentForm.date && !pay.customerReceiptReversalId &&
      projectPaymentInAmount(pay) === enteredAmount);
  const received = projectPays.reduce((sum, pay) => sum + projectPaymentInAmount(pay), 0);
  const inAccountable = accountablePayments
    .filter(ac => financeRowMatchesProject(ac, project))
    .reduce((sum, ac) => sum + Math.max(0, accountableBalance(ac)), 0);
  const {expenses:total,profit}=portfolioTotals([project],[],()=>cat);
  const toReimburse = ownExpenses.filter(e => financeRowMatchesProject(e, project) && e.status === 'Ожидает');
  const categoryById = new Map(expenseCategories.map(c => [c.id, c]));
  const projectManualExpenses = [...manualExpenses]
    .filter(expense => financeRowMatchesProject(expense, project))
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  // Direct object expenses are part of the project cash ledger. A linked
  // payout is omitted here because the expense row already represents that
  // cost; this keeps the visible movement and totals from double-counting it.
  const projectDirectExpenses = projectManualExpenses
    .filter(expense => isDirectObjectExpense(expense) && Number(expense.amount || 0) > 0);
  const ledgerRows = [
    ...projectPays
      .filter(pay => !(projectPaymentSignedAmount(pay) < 0
        && projectPaymentSettlesDirectExpense(pay, projectDirectExpenses)))
      .map(payment => ({key: 'payment-' + payment.id, kind: 'payment', payment})),
    ...projectDirectExpenses.map(expense => ({key: 'expense-' + expense.id, kind: 'expense', expense})),
  ].sort((a, b) => {
    const dateA = String(a.payment?.date || a.expense?.date || '');
    const dateB = String(b.payment?.date || b.expense?.date || '');
    return dateB.localeCompare(dateA) || Number((b.payment?.id || b.expense?.id) || 0)
      - Number((a.payment?.id || a.expense?.id) || 0);
  });
  const activeCategories = Object.entries(cat)
    .filter(([, value]) => Number(value || 0) > 0)
    .map(([id, value]) => ({
      id,
      label: categoryById.get(id)?.label || id,
      color: categoryById.get(id)?.color || C.accent,
      value,
    }));
  const workPackageLabel = pay => pay?.workPackage || pay?.work_package || '';
  const expenseAttachmentUrls = expense => String(expense?.photoUrl || expense?.photo_url || '').split(',').map(url => url.trim()).filter(Boolean);
  const isImageUrl = url => /\.(png|jpe?g|webp|gif|heic|heif|bmp|svg)(\?|$)/i.test(String(url || ''));
  const attachmentLabel = url => {
    const raw = String(url || '').split('?')[0].split('/').filter(Boolean).pop() || 'Файл';
    try {
      return decodeURIComponent(raw);
    } catch (_e) {
      return raw;
    }
  };
  const openAttachment = url => {
    const src = typeof fileSrc === 'function' ? fileSrc(url) : url;
    if (isImageUrl(url) && typeof setShowPhotoModal === 'function') {
      setShowPhotoModal(src);
      return;
    }
    if (typeof window !== 'undefined') window.open(src, '_blank', 'noopener,noreferrer');
  };

  const verifiedActs = (projectDocuments || []).filter(doc =>
    doc.side === 'customer' && doc.docType === 'Акт КС-3' &&
    Array.isArray(doc.partySnapshot?.includedKs2) && doc.partySnapshot.includedKs2.length>0 &&
    Number(doc.companyId) === Number(project?.companyId ?? project?.company_id) &&
    Number(doc.projectId) === Number(project?.id) && doc.signStatus === 'Подписан' &&
    doc.scanUrl && doc.partySnapshotHash && doc.partySnapshot?.bothSignaturesVerified === true &&
    doc.partySnapshot?.frozenBy?.role === 'директор' && doc.partySnapshot?.source?.fileUrl === doc.scanUrl);
  const paymentBasis = verifiedActs.find(doc => String(doc.id) === customerPaymentForm.actId &&
    doc.partySnapshotHash === customerPaymentForm.snapshot);
  const advanceEntries = projectPays.flatMap(pay=>creditsOf(pay,project));
  const remaining = doc => {
    const server = settlementRemaining(serverSettlement, doc.id);
    if (server != null && Number.isFinite(server)) return server;
    return (Math.round(Number(doc.amount || 0) * 100)
      - appliedCents(advanceEntries.filter(row=>row.documentId===doc.id)) - projectPays.reduce((n, pay) =>
      Number(pay.customerActDocumentId) === Number(doc.id) ? n + Math.round(Number(pay.amount) * 100) : n, 0)) / 100;
  };
  const certifiedKopecks = verifiedActs.reduce((sum, doc) =>
    sum + Math.round(Number(doc.amount || 0) * 100), 0);
  // An unlinked receipt is already included in cash received. Never use its
  // amount or description to choose a certificate or reduce its balance.
  const unlinkedKopecks = projectPays.reduce((sum, pay) =>
    pay.customerActDocumentId ? sum : sum + Math.round(projectPaymentInAmount(pay) * 100), 0) - appliedCents(advanceEntries);
  const openKopecks = verifiedActs.reduce((sum, doc) =>
    sum + Math.max(0, Math.round(remaining(doc) * 100)), 0);
  const receiptKey = React.useRef(null);
  const addCustomerPayment = async () => {
    const amount = enteredAmount;
    setCustomerPaymentError('');
    if (!customerPaymentForm.amount || amount === 0) {
      setCustomerPaymentError('Укажите сумму оплаты больше нуля.');
      return;
    }
    if (amount === null) {
      setCustomerPaymentError('Укажите сумму с точностью до копейки. Максимум 999 999 999 999,99 ₽.');
      return;
    }
    if (customerPaymentForm.actId && !paymentBasis) {
      setCustomerPaymentError('Данные КС-3 изменились. Выберите актуальный экземпляр.');
      return;
    }
    if (!unconfirmed && paymentBasis && amount > remaining(paymentBasis)) {
      setCustomerPaymentError('Сумма превышает неоплаченный остаток по выбранной КС-3.');
      return;
    }
    setCustomerPaymentBusy(true);
    try {
      let allocation = {};
      if (paymentBasis) {
        if (!receiptKey.current) {
          // UUIDv8 is reserved for 1C. A manual retry must keep its UUIDv4.
          try {
            receiptKey.current = commandUuid().replace(/-/g, '');
          } catch {
            setCustomerPaymentError('Откройте программу по HTTPS в современном браузере.');
            return;
          }
        }
        allocation = {companyId:paymentBasis.companyId, customerActDocumentId:paymentBasis.id,
          customerActSnapshotHash:paymentBasis.partySnapshotHash,customerActPaymentKey:receiptKey.current};
      }
      const response = await fetch(API + '/project-payments', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...customerPaymentBody({
          project,
          projectName,
          amount,
          note: customerPaymentForm.note || '',
          date: customerPaymentForm.date || today(),
          addedBy: user.name,
          moneyAccount: customerPaymentForm.moneyAccount || 'bank',
        }), ...allocation}),
      });
      const result = await response.json().catch(() => null);
      if (response.status === 403 && result?.detail === 'Нет доступа к объекту') {
        setCustomerPaymentError('Нет доступа к объекту. Сервер отклонил эту попытку. Проверьте выбранную компанию и откройте объект заново.');
        return;
      }
      if (!response.ok && response.status >= 400 && response.status < 500) {
        setCustomerPaymentError(typeof result?.detail === 'string' ? result.detail : 'Не удалось добавить оплату от заказчика.');
        return;
      }
      const companyId = Number(project?.companyId ?? project?.company_id);
      if (!response.ok || !confirmedCustomerPayment(result, companyId, paymentBasis?.id)) {
        throw new Error('Unconfirmed receipt');
      }
      receiptKey.current = null;
      setUnconfirmed(false);
      setCustomerPaymentForm({ amount: '', date: today(), note: '', moneyAccount: 'bank' });
      setShowCustomerPaymentForm(false);
      if (result.duplicate) {
        setCustomerPaymentError('Поступление №' + result.id + ' уже есть в журнале. Повторно деньги не учтены.');
      }
      try {
        await refreshFinance();
      } catch {
        setCustomerPaymentError('Платёж №' + result.id + ' сохранён. Обновите страницу для сверки журнала.');
      }
    } catch {
      setUnconfirmed(true);
      setCustomerPaymentError(paymentBasis
        ? 'Подтверждение оплаты по КС-3 не получено. Повторите сохранение с теми же данными.'
        : 'Подтверждение не получено. Проверьте журнал перед новым вводом платежа.');
      if (!paymentBasis) {
        try { await refreshFinance(); } catch { /* Keep the warning and entered data. */ }
      }
    } finally {
      setCustomerPaymentBusy(false);
    }
  };

  const updateOwnExpenseStatus = async (expense, status) => {
    const expenseId = expense.id;
    if (status === 'Возмещено' && !(await confirmAction('Подтвердить возмещение ' + formatRub(expense.amount) + ' сотруднику «' + (expense.employeeName || '—') + '»?'))) return;
    const reason = status === 'Отклонено'
      ? (await askText('Почему отклоняете трату? Сотрудник увидит объяснение.', '')) : undefined;
    if (reason === null) return;
    if (reason !== undefined && (!reason.trim() || reason.trim().length > 1000)) {
      window.alert('Укажите причину отклонения до 1000 символов');
      return;
    }
    const response = await fetch(API + '/own-expenses/' + expenseId, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({status, rejectionReason: reason?.trim()}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      window.alert(error.detail || 'Не удалось изменить статус траты');
      return;
    }
    await refreshFinance();
  };

  return (
    <div>
      <div style={{alignItems:'center',display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap'}}>
        <button
          disabled={showCustomerPaymentForm || customerPaymentBusy}
          onClick={() => {
            receiptKey.current = null;
            setUnconfirmed(false);
            setCustomerPaymentForm({ amount: '', date: today(), note: '', moneyAccount: 'bank' });
            setCustomerPaymentError('');
            setShowCustomerPaymentForm(true);
          }}
          style={{...btnO, fontSize: '12px', padding: '7px 14px'}}
        >
          <Plus size={13}/>Оплата от заказчика
        </button>
        {canAddExpense && (
          <button onClick={() => {
            setAddExpenseProject(projectName);
            setNewManualExpense(createManualExpenseForm({
              projectId: project?.id || '',
              projectName,
            }));
          }} style={{...btnB, fontSize: '12px', padding: '7px 14px'}}>
            <Plus size={13}/>Расход по объекту
          </button>
        )}
        <button onClick={() => {
          setShowAccountableForm(true);
          setNewAccountable(createAccountablePaymentForm({
            projectName,
            projectId: project?.id || '',
          }));
        }} style={{...btnG, fontSize: '12px', padding: '7px 14px'}}>
          <Plus size={13}/>Выдать деньги сотруднику
        </button>
        {toReimburse.length > 0 && (
          <div style={{display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 14px', backgroundColor: C.warningLight, borderRadius: '8px', border: '1.5px solid ' + C.warningBorder}}>
            <span style={{fontSize: '12px', color: C.warning, fontWeight: '600'}}>
              {'⏳ К возмещению: ' + formatRub(toReimburse.reduce((sum, e) => sum + Number(e.amount), 0))}
            </span>
          </div>
        )}
      </div>

      {!showCustomerPaymentForm && customerPaymentError && <p role="status">{customerPaymentError}</p>}
      {showCustomerPaymentForm && (
        <div style={{...card, padding: '14px', marginBottom: '12px', border: '1.5px solid ' + C.accentBorder, backgroundColor: C.bgWhite}}>
          <b style={{color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px'}}>Оплата от заказчика</b>
          <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: '8px'}}>
            <label style={{display:'grid',gap:4,gridColumn:'1 / -1',fontSize:12}}>
              Основание поступления
              <select aria-label="Основание поступления" style={{...inp,margin:0}} disabled={paymentLocked}
                value={customerPaymentForm.actId || ''} onChange={e=>{
                  const actId=e.target.value;
                  const selected=verifiedActs.find(d=>String(d.id)===actId);
                  receiptKey.current=null;
                  setCustomerPaymentForm({...customerPaymentForm,actId,snapshot:selected?.partySnapshotHash});
                  setCustomerPaymentError('');
                }}>
                <option value="">Поступление по объекту без привязки к КС-3</option>
                {verifiedActs.map(doc=><option key={doc.id} value={doc.id} disabled={remaining(doc)<=0}>
                  {doc.docType} № {doc.number || doc.id} · {doc.docDate} · остаток {remaining(doc).toLocaleString('ru-RU')} ₽
                </option>)}
              </select>
              {!verifiedActs.length && <span>КС-3 появится после того, как директор подтвердит подписи и состав КС-2.</span>}
              {paymentBasis && <span>Включены КС-2 {paymentBasis.partySnapshot.includedKs2.map(d=>'№ '+(d.number||d.documentId)).join(', ')} · КС-3 за период {Number(paymentBasis.amount).toLocaleString('ru-RU')} ₽ · осталось {remaining(paymentBasis).toLocaleString('ru-RU')} ₽</span>}
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="Сумма, ₽"
              disabled={paymentLocked}
              value={customerPaymentForm.amount}
              onChange={e => setCustomerPaymentForm({...customerPaymentForm, amount: e.target.value})}
              style={{...inp, marginBottom: 0}}
            />
            <input
              type="date"
              disabled={paymentLocked}
              value={customerPaymentForm.date}
              onChange={e => setCustomerPaymentForm({...customerPaymentForm, date: e.target.value})}
              style={{...inp, marginBottom: 0}}
            />
            <label style={{display:'grid',gap:4,fontSize:12}}>
              Куда поступили деньги
              <select aria-label="Куда поступили деньги" style={{...inp,margin:0}} disabled={paymentLocked}
                value={customerPaymentForm.moneyAccount || 'bank'}
                onChange={e => setCustomerPaymentForm({...customerPaymentForm, moneyAccount: e.target.value})}>
                <option value="bank">Расчётный счёт</option>
                <option value="cash">Касса</option>
              </select>
            </label>
            <input
              placeholder="Договор, счёт или комментарий"
              disabled={paymentLocked}
              value={customerPaymentForm.note}
              onChange={e => setCustomerPaymentForm({...customerPaymentForm, note: e.target.value})}
              style={{...inp, marginBottom: 0}}
            />
          </div>
          {similarReceipt && (
            <p role="status" style={{color: C.text, fontSize: '13px', margin: '8px 0 0'}}>
              За эту дату уже есть поступление на {formatRub(enteredAmount)}. Перед сохранением сверьте запись в разделе «Движение денег по объекту».
            </p>
          )}
          {customerPaymentError && (
            <p role="alert" style={{color: C.danger, fontSize: '12px', margin: '8px 0 0'}}>{customerPaymentError}</p>
          )}
          <div style={{alignItems:'center',display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap'}}>
            <button onClick={addCustomerPayment} disabled={customerPaymentBusy || (unconfirmed && !paymentBasis)} style={{...btnO, opacity: customerPaymentBusy ? 0.65 : 1}}>
              {customerPaymentBusy ? 'Сохраняем...' : 'Сохранить оплату'}
            </button>
            <button
              onClick={() => {
                setShowCustomerPaymentForm(false);
                setUnconfirmed(false);
                setCustomerPaymentError('');
              }}
              disabled={customerPaymentBusy}
              style={btnG}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      <div style={{...card, padding: '16px', marginBottom: '12px', backgroundColor: C.accentLight, border: '1.5px solid ' + C.accentBorder}}>
        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', cursor: 'pointer'}} onClick={() => setShowBalanceDetails(!showBalanceDetails)}>
          <b style={{color: C.text, fontSize: '14px'}}>💰 Баланс объекта</b>
          <span style={{fontSize: '12px', color: C.accent}}>{showBalanceDetails ? '▲ Свернуть' : '▼ Подробнее'}</span>
        </div>
        <div className="grid-2-mobile-1" style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px'}}>
          <div style={{padding: '10px', backgroundColor: C.bgWhite, borderRadius: '8px'}}>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 2px'}}>Получено от заказчика</p>
            <b style={{color: C.success, fontSize: '15px'}}>{formatRub(received)}</b>
          </div>
          <div style={{padding: '10px', backgroundColor: C.bgWhite, borderRadius: '8px'}}>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 2px'}}>{user?.role === 'зам_директора' ? 'Расходы без выплат исполнителям' : 'Все расходы'}</p>
            <b style={{color: C.danger, fontSize: '15px'}}>{formatRub(total)}</b>
          </div>
          <div style={{padding: '10px', backgroundColor: C.bgWhite, borderRadius: '8px'}}>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 2px'}}>Выдано сотрудникам за вычетом отчётов</p>
            <b style={{color: C.warning, fontSize: '15px'}}>{formatRub(inAccountable)}</b>
          </div>
          {user?.role !== 'зам_директора' && (
            <div style={{padding: '10px', backgroundColor: C.bgWhite, borderRadius: '8px'}}>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 2px'}}>По актам исполнителей</p>
            <b style={{color: C.text, fontSize: '15px'}}>{project.signedActSummary ? formatRub(project.signedActSummary.total) : 'Нужна сверка'}</b>
          </div>
          )}
          {showProfit && (
            <div style={{padding: '10px', backgroundColor: profit >= 0 ? C.successLight : C.dangerLight, borderRadius: '8px', border: '1.5px solid ' + (profit >= 0 ? C.successBorder : C.dangerBorder)}}>
              <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 2px'}}>Прибыль</p>
              <b style={{color: profit >= 0 ? C.success : C.danger, fontSize: '15px'}}>{profit===null ? 'Нужна сверка выполнения' : formatRub(profit)}</b>
            </div>
          )}
        </div>
      </div>

      <CustomerSettlementPanel project={project} C={C} card={card} btnG={btnG} onLoaded={setServerSettlement} reloadToken={settlementTick} />
      {verifiedActs.length > 0 && (
        <section aria-label="Расчёты по КС-3" style={{...card,padding:14,marginBottom:12}}>
          <p style={{margin:'0 0 6px'}}>Сумма подтверждённых КС-3 — {formatRub((serverSettlement ? Number(serverSettlement.acceptedAmount) * 100 : certifiedKopecks) / 100)}</p>
          <b>Остаток по подтверждённым КС-3 — {formatRub((serverSettlement ? Number(serverSettlement.remainingDebt) * 100 : openKopecks) / 100)}</b>
          {unlinkedKopecks > 0 && <p style={{fontSize:13,margin:'8px 0'}}>
            Поступления без привязки к КС-3 — {formatRub(unlinkedKopecks / 100)}.
            {' '}Эти деньги уже входят в поступления от заказчика. Сверьте их с договором перед запросом оплаты.
          </p>}
          {verifiedActs.map(doc => {
            const balance = remaining(doc);
            return <div key={doc.id} style={{fontSize:13,padding:'8px 0',borderTop:'1px solid '+C.border}}>
              КС-3 № {doc.number || doc.id} · {doc.docDate} · сумма {formatRub(doc.amount)}
              {' · учтено '+formatRub(Number(doc.amount) - balance)}
              {' · '+(balance < 0 ? 'нужна сверка' : 'остаток '+formatRub(balance))}
            </div>;
          })}
          <CustomerAdvanceCredit key={[project.companyId,project.id,user?.id].join('/')}
            project={project} payments={projectPays} acts={verifiedActs} user={user} reload={refreshFinance} inp={inp} btn={btnG}
            openFile={basis=>{
              const file=projectDocuments.find(d=>d.id===basis.documentId && d.projectId===project.id &&
                d.companyId===(project.companyId ?? project.company_id) && d.partySnapshotHash===basis.partySnapshotHash);
              if (file?.scanUrl) openAttachment(file.scanUrl);
              else window.alert('Договор не найден в документах объекта. Обновите карточку.');
            }}/>
        </section>
      )}

      {showBalanceDetails && (
        <div style={{...card, padding: '16px', marginBottom: '12px'}}>
          <b style={{color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px'}}>📊 Расходы по категориям</b><small>{expenseBasis}</small>
          <div className="grid-2-mobile-1" style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px'}}>
            {activeCategories.map(c => (
              <div key={c.id} style={{padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1.5px solid ' + C.border}}>
                <p style={{margin: '0 0 2px', fontSize: '11px', color: C.textSec}}>{c.label}</p>
                <b style={{fontSize: '14px', color: c.color}}>{formatRub(Number(c.value || 0))}</b>
              </div>
            ))}
            {activeCategories.length === 0 && <p style={{color: C.textMuted, fontSize: '12px', gridColumn: 'span 2', textAlign: 'center', padding: '10px'}}>Расходов пока нет. Добавьте первый расход в разделе «Бухгалтерия».</p>}
          </div>
        </div>
      )}

      {projectManualExpenses.length > 0 && (
        <div style={{...card, padding: '16px', marginBottom: '12px'}}>
          <b style={{color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px'}}>📎 Последние расходы по объекту</b>
          {projectManualExpenses.slice(0, 10).map(expense => {
            const urls = expenseAttachmentUrls(expense);
            const category = categoryById.get(expense.category)?.label || expense.category || 'Расход';
            return (
              <div key={expense.id} style={{display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: '10px', padding: '8px 0', borderBottom: '1px solid ' + C.border, alignItems: 'start'}}>
                <div style={{minWidth: 0}}>
                  <div style={{display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap'}}>
                    <b style={{fontSize: '13px', color: C.text, overflowWrap: 'anywhere'}}>{category}</b>
                    {expense.source && <span style={{fontSize: '10px', color: C.textMuted, backgroundColor: C.bg, border: '1px solid ' + C.border, borderRadius: '999px', padding: '1px 6px'}}>{expense.source === 'manual' ? 'Введено вручную' : expense.source}</span>}
                  </div>
                  {(expense.note || expense.date || expense.addedBy) && (
                    <p style={{color: C.textSec, margin: '2px 0', fontSize: '12px', overflowWrap: 'anywhere'}}>
                      {[expense.note, formatRuDate(expense.date), expense.addedBy].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {urls.length > 0 && (
                    <div style={{display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '5px'}}>
                      {urls.map((url, index) => {
                        const isImage = isImageUrl(url);
                        return (
                          <button key={url + index} type='button' onClick={() => openAttachment(url)} title={attachmentLabel(url)} style={{...btnG, padding: '3px 7px', fontSize: '11px', maxWidth: '160px'}}>
                            {isImage ? <Image size={12}/> : <FileText size={12}/>}
                            <span style={{overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{isImage ? 'Фото ' + (index + 1) : attachmentLabel(url)}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div style={{display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'flex-end', flexWrap: 'wrap'}}>
                  {urls.length > 0 && <span style={{fontSize: '11px', color: C.accent, display: 'flex', alignItems: 'center', gap: '3px'}}><Paperclip size={12}/>{urls.length}</span>}
                  <b style={{color: C.danger, fontSize: '13px', whiteSpace: 'nowrap'}}>{formatRub(Number(expense.amount || 0))}</b>
                </div>
              </div>
            );
          })}
          {projectManualExpenses.length > 10 && <p style={{margin: '8px 0 0', color: C.textMuted, fontSize: '11px'}}>Показаны последние 10 расходов.</p>}
        </div>
      )}

      {toReimburse.length > 0 && (
        <div style={{...card, padding: '16px', marginBottom: '12px'}}>
          <b style={{color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px'}}>⏳ К возмещению</b>
          {toReimburse.map(e => {
            const urls = (e.photoUrl || '').split(',').filter(Boolean);
            return (
              <div key={e.id} style={{display: 'flex', flexWrap: 'wrap',  justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid ' + C.border}}>
                <div>
                  <b style={{fontSize: '13px', color: C.text}}>{e.employeeName}</b>
                  <p style={{color: C.textSec, margin: '2px 0', fontSize: '12px'}}>{e.description}</p>
                </div>
                <div style={{display: 'flex', flexWrap: 'wrap',  gap: '8px', alignItems: 'center'}}>
                  <b style={{color: C.accent, fontSize: '13px'}}>{formatRub(Number(e.amount))}</b>
                  {urls.length === 1 && <button aria-label="Посмотреть фото" title="Посмотреть фото" onClick={() => setShowPhotoModal(fileSrc(urls[0]))} style={{...btnG, padding: '3px 8px', fontSize: '11px'}}>📷</button>}
                  {urls.length > 1 && <button onClick={() => setShowPhotoModal(fileSrc(urls[0]))} style={{...btnG, padding: '3px 8px', fontSize: '11px'}}>📷 {urls.length}</button>}
                  <SubmitButton onClick={() => updateOwnExpenseStatus(e, 'Возмещено')} style={{...btnO, padding: '3px 8px', fontSize: '11px'}}>Возместить</SubmitButton>
                  <SubmitButton onClick={() => updateOwnExpenseStatus(e, 'Отклонено')} style={{...btnR, padding: '3px 8px', fontSize: '11px'}}>Отклонить</SubmitButton>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ledgerRows.length > 0 && (
        <div style={{...card, padding: '16px', marginBottom: '12px'}}>
          <b style={{color: C.text, fontSize: '14px', display: 'block', marginBottom: '10px'}}>📋 Движение денег по объекту</b>
          {ledgerRows.map(row => {
            const pay = row.payment;
            const expense = row.expense;
            const signed = pay ? projectPaymentSignedAmount(pay) : -Math.abs(Number(expense.amount || 0));
            const title = pay ? (pay.note || 'Оплата')
              : 'Расход: ' + (expense.note || categoryById.get(expense.category)?.label || 'Прямой расход');
            return (
              <div key={row.key} style={{display: 'flex', justifyContent: 'space-between', gap: '8px', padding: '6px 0', borderBottom: '1px solid ' + C.border}}>
                <div style={{minWidth: 0, overflowWrap: 'anywhere'}}>
                  <span style={{fontSize: '12px', color: C.text}}>{title}</span>
                  {pay && workPackageLabel(pay) && <span style={{fontSize: '11px', color: C.info, marginLeft: '8px'}}>📁 {workPackageLabel(pay)}</span>}
                  {expense?.source === 'manual' && <span style={{fontSize: '11px', color: C.textMuted, marginLeft: '8px'}}>Введено вручную</span>}
                  <span style={{fontSize: '11px', color: C.textMuted, marginLeft: '8px'}}>{formatRuDate(pay?.date || expense?.date)}</span>
                </div>
                <b style={{whiteSpace: 'nowrap', fontSize: '12px', color: signed >= 0 ? C.success : C.danger}}>{formatSignedRub(signed)}</b>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
