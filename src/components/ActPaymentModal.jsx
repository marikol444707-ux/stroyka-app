import SubmitButton from './common/SubmitButton';
import { actOperationalRemaining, actAdvance, actRetention, actToolDeduction } from '../utils/actSettlement';
import NpdReceipt, {completeReceipt,isNpd} from '../features/payments/NpdReceipt';
import React from 'react';
import { Check } from 'lucide-react';
import { formatRub } from '../utils/formatMoney';
import FormErrorNotice from './common/FormErrorNotice';

export default function ActPaymentModal({
  companyId, upload, showPayActModal,
  setShowPayActModal,
  C,
  card,
  inp,
  btnO,
  btnG,
  newPayment,
  setNewPayment,
  paymentTypes,
  financeUsers,
  roleLabels,
  saveActPayment,
  actPayments,
}) {
  const [receipt,setReceipt]=React.useState(()=>isNpd(showPayActModal)?{}:null);
  if (!showPayActModal) return null;
  const payments = actPayments.filter(p=>p.actId===showPayActModal.id);
  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',display:'flex',justifyContent:'center',alignItems:'center',zIndex:1500}}>
      <div style={{...card,padding:'30px',width:'440px',maxWidth:'96vw',maxHeight:'90vh',overflow:'auto',boxSizing:'border-box'}}>
        <h3 style={{color:C.text,marginBottom:'5px',fontWeight:'700'}}>Добавить оплату</h3>
        <p style={{color:C.textSec,fontSize:'13px',marginBottom:'15px'}}>{'Акт №'+showPayActModal.id+' · '+showPayActModal.masterName}</p>
        <p>Зачтён аванс: {formatRub(actAdvance(showPayActModal))} · Остаток по акту: {formatRub(actOperationalRemaining(showPayActModal))}</p>
        <p>Гарантийное удержание: {formatRub(actRetention(showPayActModal))}. Освобождается отдельно в разделе «Закрытие» после проверки договора.</p>
        <p>Удержано за инструмент: {formatRub(actToolDeduction(showPayActModal))}</p>
        <FormErrorNotice message={newPayment.saveError} onClose={() => setNewPayment({...newPayment, saveError: ''})} />
        <div className="grid-2-mobile-1" onChange={() => setNewPayment(prev => (prev?.saveError ? { ...prev, saveError: '' } : prev))} style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
          <input placeholder="Сумма *" type="text" inputMode="decimal" value={newPayment.amount} onChange={e=>setNewPayment({...newPayment,amount:e.target.value,saveError:''})} style={{...inp,marginBottom:0}}/>
          <select value={newPayment.paymentType} onChange={e=>setNewPayment({...newPayment,paymentType:e.target.value})} style={{...inp,marginBottom:0}}>{paymentTypes.map(t=><option key={t} value={t}>{t}</option>)}</select>
          <select value={newPayment.paidBy} onChange={e=>setNewPayment({...newPayment,paidBy:e.target.value})} style={{...inp,marginBottom:0}}><option value="">Кто выплатил</option>{financeUsers.map(u=><option key={u.id} value={u.name}>{u.name+' ('+roleLabels[u.role]+')'}</option>)}<option value="__manual__">Ввести вручную</option></select>
          <label className="form-date"><span>Дата платежа · дд.мм.гггг</span><input title="Дата платежа · ДД.ММ.ГГГГ" aria-label="Дата платежа" type="date" value={newPayment.date} onChange={e=>setNewPayment({...newPayment,date:e.target.value})} style={{...inp,marginBottom:0}}/></label>
        </div>
        {newPayment.paidBy==='__manual__'&&<input placeholder="ФИО выплатившего" value={newPayment.paidByManual||''} onChange={e=>setNewPayment({...newPayment,paidByManual:e.target.value})} style={{...inp,marginTop:'10px'}}/>}
        <input placeholder="Примечание" value={newPayment.notes} onChange={e=>setNewPayment({...newPayment,notes:e.target.value})} style={{...inp,marginTop:'8px'}}/>
        <label><input type="checkbox" checked={!!receipt} disabled={isNpd(showPayActModal)}
          onChange={event=>setReceipt(event.target.checked?{}:null)}/> Самозанятый · приложить чек НПД</label>
        {receipt && <NpdReceipt companyId={companyId || showPayActModal.companyId} upload={upload} value={receipt} onChange={setReceipt}/>}
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px'}}><SubmitButton disabled={!!receipt && !completeReceipt(receipt)} onClick={()=>saveActPayment(showPayActModal.id,receipt || undefined)} style={btnO}><Check size={14}/>Записать</SubmitButton><button onClick={()=>setShowPayActModal(null)} style={btnG}>Отмена</button></div>
        <div style={{marginTop:'15px',borderTop:'1.5px solid '+C.border,paddingTop:'12px'}}>
          <b style={{color:C.text,fontSize:'13px'}}>История оплат:</b>
          {payments.map(p=>(<div key={p.id} style={{display:'flex',justifyContent:'space-between',padding:'5px 0',borderBottom:'1px solid '+C.border,fontSize:'12px'}}><span style={{color:C.textSec}}>{p.date+' · '+p.paymentType+' · '+p.paidBy}</span><b style={{color:C.success}}>{formatRub(p.amount)}</b></div>))}
          {payments.length===0&&<p style={{color:C.textMuted,fontSize:'12px',margin:'6px 0'}}>Оплат нет</p>}
        </div>
      </div>
    </div>
  );
}
