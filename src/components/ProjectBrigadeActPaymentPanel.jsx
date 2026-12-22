import { checkedWrite } from '../utils/checkedWrite';
import React from 'react';
import { Eye, Plus, ScrollText, Trash2, Upload } from 'lucide-react';
import { API } from '../api';
import ContractSettlementPanel from '../features/work-material-accounting/ContractSettlementPanel';
import { brigadeAmounts, cents } from '../utils/print/actAmounts';
import { buildBrigadeActDocContent } from '../utils/print/contractorActDocumentBuilders';
import { formatRub } from '../utils/formatMoney';

export default function ProjectBrigadeActPaymentPanel({
  companyContext, user, onChanged,
  project,
  selectedBrigadeContract,
  brigadeContractItems = [],
  brigadePayments = [],
  showFinance = false,
  readOnly = false,
  userName = '',
  setNewBrigadePayment,
  setShowBrigadePayModal,
  setSelectedBrigadeContract,
  setBrigadeContracts,
  deleteBrigadePayment,
  showPreview,
  uploadPhoto,
  fileSrc,
  C,
  card,
  btnO,
  btnG,
  btnB,
  btnR,
}) {
  if (selectedBrigadeContract.settlementVersion === 2) {
    return <ContractSettlementPanel readOnly={readOnly} contract={selectedBrigadeContract} {...{companyContext, user, C, showPreview, onChanged}} />;
  }
  const {payable:due, savings:economyTotal} = brigadeAmounts(brigadeContractItems);
  const paid = (brigadePayments || []).reduce((sum,payment)=>sum+cents(payment.amount),0)/100;
  const owe = Math.max(0, cents(due)-cents(paid))/100;

  const showActPreview = () => {
    const items = brigadeContractItems.filter(item => item.doneQuantity > 0);
    if (!items.length) {
      alert('Нет выполненных работ');
      return;
    }

    const html = buildBrigadeActDocContent(
      {...selectedBrigadeContract,projectName:project.name},
      {allBrigadeItems:items.map(item=>({...item,contractId:item.contractId ?? selectedBrigadeContract.id})),
       companyName:companyContext?.selectedCompany?.companyName}
    );
    showPreview(html, 'Акт');
  };

  const uploadSignedAct = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    const url = await uploadPhoto(file, {
      projectName: selectedBrigadeContract.projectName,
      context: 'brigade-contracts',
    });
    if (!url) return;

    if (!await checkedWrite(API + '/brigade-contracts/' + selectedBrigadeContract.id, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...selectedBrigadeContract, actScanUrl: url}),
    })) return false;
    setSelectedBrigadeContract(prev => ({...prev, actScanUrl: url}));
    setBrigadeContracts(prev => prev.map(contract => (
      contract.id === selectedBrigadeContract.id ? {...contract, actScanUrl: url} : contract
    )));
  };

  const openPaymentModal = () => {
    setNewBrigadePayment({
      amount: String(owe > 0 ? owe : ''),
      paidBy: userName,
      paidDate: new Date().toISOString().split('T')[0],
      note: '',
    });
    setShowBrigadePayModal(true);
  };

  return (
    <>
      {brigadeContractItems.length > 0 && (
        <div style={{...card, padding: '16px', marginTop: '16px', backgroundColor: C.successLight, border: '1.5px solid ' + C.successBorder}}>
          <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px'}}>
            <div><b style={{color: C.text, fontSize: '14px'}}>К оплате бригаде:</b></div>
            <div style={{textAlign: 'right'}}>
              <b style={{color: C.accent, fontSize: '18px', display: 'block'}}>{formatRub(due)}</b>
              <b style={{color: C.success, fontSize: '13px'}}>{formatRub(Math.abs(economyTotal)) + (economyTotal < 0 ? ' перерасход' : ' экономия')}</b>
            </div>
          </div>
          <button onClick={showActPreview} style={{...btnO, width: '100%', justifyContent: 'center'}}>
            <ScrollText size={14}/>Сформировать акт
          </button>
          <div style={{display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px', flexWrap: 'wrap', borderTop: '1px solid ' + C.border, paddingTop: '12px'}}>
            {selectedBrigadeContract.actScanUrl ? (
              <>
                <span style={{fontSize: '12px', color: C.success, fontWeight: '600'}}>✅ Подписанный акт загружен — оплата разрешена</span>
                <a href={fileSrc(selectedBrigadeContract.actScanUrl)} target="_blank" rel="noreferrer" style={{...btnB, padding: '4px 8px', fontSize: '11px', textDecoration: 'none'}}>
                  <Eye size={11}/>Скан
                </a>
              </>
            ) : (
              <span style={{fontSize: '12px', color: C.warning, fontWeight: '600'}}>⏳ Скан подписанного акта не загружен — оплата заблокирована</span>
            )}
            {showFinance && (
              <label style={{...btnG, cursor: 'pointer', margin: 0, fontSize: '11px', padding: '5px 10px'}}>
                <Upload size={12}/>{selectedBrigadeContract.actScanUrl ? 'Заменить скан' : 'Загрузить подписанный акт'}
                <input type="file" style={{display: 'none'}} onChange={uploadSignedAct}/>
              </label>
            )}
          </div>
        </div>
      )}

      <div style={{...card, padding: '16px', marginTop: '16px'}}>
        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px'}}>
          <b style={{color: C.text, fontSize: '14px'}}>💰 Оплаты бригаде</b>
          {showFinance && due > 0 && (
            selectedBrigadeContract.actScanUrl ? (
              <button onClick={openPaymentModal} style={btnO}><Plus size={14}/>Записать оплату</button>
            ) : (
              <button onClick={() => alert('Оплата заблокирована: сначала загрузите скан подписанного акта бригады (ниже, у кнопки «Сформировать акт»).')} style={{...btnG, opacity: 0.6}} title="Нет скана подписанного акта">
                <Plus size={14}/>Оплата 🔒
              </button>
            )
          )}
        </div>
        <div className="grid-3-mobile-1" style={{display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '10px', marginBottom: '12px'}}>
          <div>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 3px'}}>К оплате</p>
            <b style={{color: C.accent, fontSize: '15px'}}>{formatRub(due)}</b>
          </div>
          <div>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 3px'}}>Оплачено</p>
            <b style={{color: C.success, fontSize: '15px'}}>{formatRub(paid)}</b>
          </div>
          <div>
            <p style={{color: C.textSec, fontSize: '11px', margin: '0 0 3px'}}>Остаток</p>
            <b style={{color: owe > 0 ? C.danger : C.success, fontSize: '15px'}}>{owe > 0 ? formatRub(owe) : '✓ закрыто'}</b>
          </div>
        </div>
        {(brigadePayments || []).length > 0 ? (
          <div style={{borderTop: '1px solid ' + C.border, paddingTop: '8px'}}>
            {brigadePayments.map(payment => (
              <div key={payment.id} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 0', borderBottom: '1px solid ' + C.border, fontSize: '12px'}}>
                <span style={{color: C.textSec}}>{(payment.paidDate || '') + ' · ' + (payment.paidBy || '') + (payment.note ? ' · ' + payment.note : '')}</span>
                <span style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                  <b style={{color: C.success}}>{formatRub(Number(payment.amount || 0))}</b>
                  {showFinance && (
                    <button aria-label="Удалить платёж" title="Удалить платёж" onClick={() => deleteBrigadePayment(payment.id)} style={{...btnR, padding: '2px 6px'}}>
                      <Trash2 size={10}/>
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p style={{color: C.textMuted, fontSize: '12px', margin: 0}}>Оплат пока нет</p>
        )}
      </div>
    </>
  );
}
