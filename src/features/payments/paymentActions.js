import { readRubleInput } from '../../utils/paymentMoney';
import { checkedWrite } from '../../utils/checkedWrite';
import { privateScopeFromStorage, readPrivateJson, writePrivateJson } from '../app-shell/privateBrowserStorage';
import { createActPaymentForm, createBrigadePaymentForm } from './paymentInitialForms';
import { confirmAction } from '../../utils/actionDialogs';

export const createPaymentActions = ({
  API,
  actPayments,
  interimActs,
  loadPricelistItems,
  newBrigadePayment,
  newPayment,
  refreshData,
  selectedBrigadeContract,
  setActPayments,
  setBrigadeContractItems,
  setBrigadePayments,
  setNewBrigadePayment,
  setNewPayment,
  setSelectedBrigadeContract,
  setShowBrigadePayModal,
  setShowPayActModal,
  user,
}) => {
  const saveActPayment = async (actId, npdReceipt) => {
    if (!newPayment.amount || !newPayment.date) { setNewPayment(prev => ({...prev, saveError: 'Заполните сумму и дату'})); return; }
    const act = interimActs.find(a => a.id === actId);
    if (!act) return;
    const amount = readRubleInput(newPayment.amount);
    if (!Number.isFinite(amount) || amount <= 0) { setNewPayment(prev => ({...prev, saveError: 'Введите сумму оплаты больше нуля'})); return; }
    const paymentNote = 'Оплата акта #' + actId + ' · ' + (act.masterName || act.brigadeName || act.performerName || 'исполнитель') + (newPayment.notes ? ' · ' + newPayment.notes : '');
    const paymentScope = privateScopeFromStorage();
    const payRes = await fetch(API + '/interim-acts/' + actId + '/pay', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({
        amount,
        note: paymentNote,
        npdReceipt,
        paidDate: newPayment.date,
        paidBy: newPayment.paidBy || user?.name || '',
      }),
    });
    if (!payRes.ok) {
      const err = await payRes.json().catch(() => ({detail:'Не удалось провести оплату акта'}));
      setNewPayment(prev => ({...prev, saveError: err.detail || 'Не удалось провести оплату акта'}));
      return;
    }
    const payment = {...newPayment, id:Date.now(), actId, amount};
    const currentScope = privateScopeFromStorage();
    const sameCompany = currentScope.userId === paymentScope.userId && currentScope.companyId === paymentScope.companyId;
    if (sameCompany) {
      const updated = [...actPayments, payment];
      setActPayments(updated);
      writePrivateJson('actPayments', updated, paymentScope);
    } else {
      const existing = readPrivateJson('actPayments', paymentScope, []);
      writePrivateJson('actPayments', [...(Array.isArray(existing) ? existing : []), payment], paymentScope);
    }
    await refreshData('accounting', {afterWrite: true});
    setNewPayment(createActPaymentForm());
    setShowPayActModal(null);
  };

  const openBrigadeContract = async (bc) => {
    setSelectedBrigadeContract(bc);
    try {
      const [items, pays] = await Promise.all([
        fetch(API + '/brigade-contract-items/' + bc.id).then(r => r.json()),
        fetch(API + '/brigade-payments?contract_id=' + bc.id).then(r => r.json()),
      ]);
      setBrigadeContractItems(Array.isArray(items) ? items : []);
      setBrigadePayments(Array.isArray(pays) ? pays : []);
    } catch (_) {}
    if (bc.pricelistId) await loadPricelistItems(bc.pricelistId);
  };

  const saveBrigadePayment = async () => {
    if (!selectedBrigadeContract) return;
    const sum = readRubleInput(newBrigadePayment.amount);
    if (sum <= 0) { setNewBrigadePayment(prev => ({...prev, saveError: 'Введите сумму оплаты'})); return; }
    const payRes = await fetch(API + '/brigade-payments', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        contractId:selectedBrigadeContract.id,
        amount:sum,
        paidBy:newBrigadePayment.paidBy || user.name,
        paidDate:newBrigadePayment.paidDate || new Date().toISOString().split('T')[0],
        note:newBrigadePayment.note || '',
      }),
    });
    if (!payRes.ok) {
      const err = await payRes.json().catch(() => ({detail:'Не удалось записать оплату'}));
      setNewBrigadePayment(prev => ({...prev, saveError: err.detail || 'Не удалось записать оплату'}));
      return;
    }
    const pays = await fetch(API + '/brigade-payments?contract_id=' + selectedBrigadeContract.id).then(r => r.json());
    setBrigadePayments(Array.isArray(pays) ? pays : []);
    setNewBrigadePayment(createBrigadePaymentForm());
    setShowBrigadePayModal(false);
    await refreshData();
  };

  const deleteBrigadePayment = async (id) => {
    if (!(await confirmAction('Удалить эту оплату?'))) return;
    if (!await checkedWrite(API + '/brigade-payments/' + id, {method:'DELETE'})) return false;
    if (selectedBrigadeContract) {
      const pays = await fetch(API + '/brigade-payments?contract_id=' + selectedBrigadeContract.id).then(r => r.json());
      setBrigadePayments(Array.isArray(pays) ? pays : []);
    }
    await refreshData();
  };

  return {
    deleteBrigadePayment,
    openBrigadeContract,
    saveActPayment,
    saveBrigadePayment,
  };
};
