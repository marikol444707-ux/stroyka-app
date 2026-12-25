import React from 'react';
import { Edit2, Scan, Truck } from 'lucide-react';

export default function ReceiveMaterialDialog({
  showReceiveDialog,
  setShowReceiveDialog,
  setShowScanInvoice,
  setNewInvoice,
  onChooseDelivery,
  C,
  card,
  btnB,
  btnG,
}) {
  if (!showReceiveDialog) return null;
  const choose = (manual) => {
    setNewInvoice?.(prev => ({ ...prev, manualReceiptReview: manual }));
    setShowReceiveDialog(false);
    setShowScanInvoice(true);
  };
  return (
    <div onClick={() => setShowReceiveDialog(false)} style={{ boxSizing: 'border-box', paddingTop: 'var(--safe-top)', paddingRight: 'var(--safe-right)', paddingBottom: 'var(--safe-bottom)', paddingLeft: 'var(--safe-left)', position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={event => event.stopPropagation()} className="mobile-modal" role="dialog" aria-label="Принять товар" style={{ ...card, padding: '24px', width: '340px', margin: '20px' }}>
        <b style={{ color: C.text, fontSize: '15px', display: 'block', marginBottom: '4px' }}>Принять товар</b>
        <p style={{ color: C.textSec, fontSize: '12px', marginBottom: '18px' }}>Выберите, как принять товар. Количество на складе появится после приёмки, а допуск к использованию — только после входного контроля.</p>
        <button type="button" onClick={() => { setShowReceiveDialog(false); onChooseDelivery?.(); }} style={{ ...btnB, width: '100%', padding: '14px', justifyContent: 'center', marginBottom: '10px', fontSize: '14px' }}><Truck size={16} />По поставке</button>
        <button type="button" onClick={() => choose(false)} style={{ ...btnB, width: '100%', padding: '14px', justifyContent: 'center', marginBottom: '10px', fontSize: '14px' }}><Scan size={16} />Сканом накладной</button>
        <button type="button" onClick={() => choose(true)} style={{ ...btnG, width: '100%', padding: '14px', justifyContent: 'center', fontSize: '14px' }}><Edit2 size={14} />Вручную</button>
        <button type="button" onClick={() => setShowReceiveDialog(false)} style={{ width: '100%', marginTop: '10px', padding: '8px', backgroundColor: 'transparent', border: 'none', color: C.textSec, cursor: 'pointer', fontSize: '13px' }}>Отмена</button>
      </div>
    </div>
  );
}
