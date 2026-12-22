import SubmitButton from './common/SubmitButton';
import React from 'react';
import { Check } from 'lucide-react';
import FormErrorNotice from './common/FormErrorNotice';

export default function BrigadePaymentModal({
  showBrigadePayModal,
  setShowBrigadePayModal,
  selectedBrigadeContract,
  C,
  card,
  inp,
  btnO,
  btnG,
  newBrigadePayment,
  setNewBrigadePayment,
  saveBrigadePayment,
}) {
  if (!showBrigadePayModal || !selectedBrigadeContract) return null;
  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:1500}} onClick={()=>setShowBrigadePayModal(false)}>
      <div style={{...card,padding:'28px',width:'400px'}} onClick={e=>e.stopPropagation()}>
        <h3 style={{color:C.text,marginBottom:'5px',fontWeight:'700'}}>💰 Записать оплату бригаде</h3>
        <p style={{color:C.textSec,fontSize:'13px',marginBottom:'15px'}}>{selectedBrigadeContract.brigadeName}</p>
        <FormErrorNotice message={newBrigadePayment.saveError} onClose={() => setNewBrigadePayment({...newBrigadePayment, saveError: ''})} />
        <input placeholder="Сумма (₽) *" type="number" step="any" inputMode="decimal" value={newBrigadePayment.amount} onChange={e=>setNewBrigadePayment({...newBrigadePayment,amount:e.target.value,saveError:''})} style={inp}/>
        <label className="form-date"><span>Дата платежа · дд.мм.гггг</span><input title="Дата платежа · ДД.ММ.ГГГГ" aria-label="Дата платежа" type="date" value={newBrigadePayment.paidDate} onChange={e=>setNewBrigadePayment({...newBrigadePayment,paidDate:e.target.value})} style={inp}/></label>
        <input placeholder="Примечание (за что / как)" value={newBrigadePayment.note} onChange={e=>setNewBrigadePayment({...newBrigadePayment,note:e.target.value})} style={inp}/>
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px'}}><SubmitButton onClick={saveBrigadePayment} style={btnO}><Check size={14}/>Записать</SubmitButton><button onClick={()=>setShowBrigadePayModal(false)} style={btnG}>Отмена</button></div>
      </div>
    </div>
  );
}
