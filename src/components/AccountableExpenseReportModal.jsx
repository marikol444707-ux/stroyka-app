import { readRubleInput } from '../utils/paymentMoney';
import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { createAccountableExpenseForm } from '../features/payments/paymentInitialForms';
import { accountableBalance, formatRub } from '../utils/formatMoney';

export default function AccountableExpenseReportModal({
  reportingPayment,
  setReportingPayment,
  C,
  card,
  inp,
  btnO,
  btnG,
  expenseCategories,
  newExpense,
  setNewExpense,
  appendPhotos,
  fileSrc,
  expenseSubmitting,
  setExpenseSubmitting,
  API,
  loadAll,
}) {
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const flight = useRef(false);
  const session = useRef(0);
  const identity = reportingPayment ? `${reportingPayment.companyId}:${reportingPayment.id}` : null;
  useEffect(() => {
    session.current += 1;
    flight.current = false;
    setUploading(false);
    setExpenseSubmitting(false);
    setError('');
    return () => { session.current += 1; };
  }, [identity, setExpenseSubmitting]);
  if (!reportingPayment) return null;

  const reset = () => {
    setReportingPayment(null);
    setNewExpense(createAccountableExpenseForm());
  };

  const submit = async () => {
    if (expenseSubmitting || uploading || flight.current) return;
    const description = newExpense.description.trim();
    const amount = readRubleInput(newExpense.amount);
    const ownAmount = readRubleInput(newExpense.ownAmount || 0) || 0;
    if (!description) return setError('Укажите, за что потрачены деньги.');
    if (!(amount > 0)) return setError('Введите сумму расхода больше нуля с точностью до копеек.');
    if (ownAmount < 0 || ownAmount > amount) return setError('Сумма своими средствами не может превышать чек.');
    if (reportingPayment.personalReceipt && !newExpense.photoUrl) return setError('Приложите фотографию чека.');
    flight.current=true;setExpenseSubmitting(true);setError('');
    const startedSession = session.current;
    const current = () => session.current === startedSession;
    try {
      const path = reportingPayment.personalReceipt ? '/accountable-payments/mine/'+reportingPayment.id+'/receipts' : '/accountable-expenses';
      const response=await fetch(API+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:reportingPayment.revision,paymentId:reportingPayment.id,description,amount,ownAmount:reportingPayment.personalReceipt?ownAmount:0,photoUrl:newExpense.photoUrl||'',date:new Date().toISOString().split('T')[0]})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok || !result.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Отчёт не подтверждён. Проверьте список перед повтором.');
      if (!current()) return;
      window.dispatchEvent(new Event('accountable-receipts-changed'));
      setReportingPayment(null);setNewExpense(createAccountableExpenseForm());
      try { await loadAll(); } catch { window.alert('Отчёт сохранён, но список не обновился. Повторно отправлять его не нужно.');return; }
      window.alert('Отчёт отправлен!');
    } catch(e) { if (current()) setError(e.message || 'Ответ не получен. Введённые данные сохранены; проверьте список отчётов.'); }
    finally { if (current()) { flight.current=false;setExpenseSubmitting(false); } }

  };

  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:500,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div className='mobile-modal' style={{...card,padding:'20px',width:'340px',margin:'20px',maxHeight:'90vh',overflowY:'auto'}}>
        {error && <p role="alert" style={{color:C.danger}}>{error}</p>}
        <b style={{color:C.text,fontSize:'15px',display:'block',marginBottom:'12px'}}>💵 Отчёт о трате</b>
        <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 12px'}}>{'Выдано: '+formatRub(Number(reportingPayment.amount)) + ' · Остаток: '+formatRub(accountableBalance(reportingPayment))}</p>
        <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 12px'}}>{'Объект: '+reportingPayment.projectName}</p>
        {reportingPayment.givenTo && <p>Получатель — {reportingPayment.givenTo} · выдача №{reportingPayment.id}</p>}
        <fieldset disabled={expenseSubmitting || uploading} style={{border:0,padding:0,margin:0}}>
        {reportingPayment.personalReceipt && <p>Приложите чек. Остаток уменьшится после подтверждения расхода.</p>}
        <select value={newExpense.category||'accountable'} onChange={e=>setNewExpense({...newExpense,category:e.target.value})} style={inp}><option value=''>Категория затрат</option>{expenseCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <input placeholder='За что потрачено *' value={newExpense.description} onChange={e=>setNewExpense({...newExpense,description:e.target.value})} style={inp}/>
        <input placeholder='Сумма (₽) *' type='text' inputMode='decimal' value={newExpense.amount} onChange={e=>setNewExpense({...newExpense,amount:e.target.value})} style={inp}/>
        {reportingPayment.personalReceipt && <input placeholder='Из них своими средствами (₽)' type='text' inputMode='decimal' value={newExpense.ownAmount||''} onChange={e=>setNewExpense({...newExpense,ownAmount:e.target.value})} style={inp}/>}
        <div style={{marginBottom:'12px'}}>
          <span style={{fontSize:'12px',color:C.textSec,display:'block',marginBottom:'6px'}}>📷 Фото чеков (можно несколько):</span>
          <label style={{cursor:'pointer'}}>
            <input type='file' accept='image/*' multiple style={{display:'none'}} onChange={async e=>{
              const input = e.target;
              if (!input.files?.length || flight.current || uploading) return;
              const started = session.current;
              setUploading(true);
              setError('');
              try {
                const photoUrl = await appendPhotos(newExpense.photoUrl, input.files, {
                  projectId: reportingPayment.projectId, projectName: reportingPayment.projectName,
                  context: 'accountable-expenses', surfaceError: true,
                });
                if (started === session.current) setNewExpense(prev => ({...prev,photoUrl}));
              } catch (failure) {
                if (started !== session.current) return;
                if (failure?.partialValue) setNewExpense(prev => ({...prev,photoUrl:failure.partialValue}));
                setError(failure?.message || 'Не удалось загрузить чек.');
              } finally {
                input.value = '';
                if (started === session.current) setUploading(false);
              }
            }}/>
            {(()=>{const urls=(newExpense.photoUrl||'').split(',').filter(Boolean);
              if (urls.length===0) return (<div style={{border:'2px dashed '+C.border,borderRadius:'8px',padding:'16px',textAlign:'center',color:C.textMuted,fontSize:'12px'}}>📷 Нажмите чтобы добавить фото<br/><span style={{fontSize:'10px'}}>можно несколько за раз</span></div>);
              return (<div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(80px,1fr))',gap:'6px',marginBottom:'8px'}}>
                  {urls.map((u,i)=>(<div key={i} style={{position:'relative'}}>
                    <img src={fileSrc(u)} alt='' style={{width:'100%',height:'80px',objectFit:'cover',borderRadius:'6px',border:'1px solid '+C.border}}/>
                    <button aria-label="Убрать из списка" title="Убрать из списка" type='button' onClick={(ev)=>{ev.preventDefault();ev.stopPropagation();const rem=urls.filter((_,j)=>j!==i).join(',');setNewExpense(prev=>({...prev,photoUrl:rem}));}} style={{position:'absolute',top:'2px',right:'2px',background:'rgba(220,38,38,0.9)',color:'white',border:'none',borderRadius:'50%',width:'20px',height:'20px',cursor:'pointer',fontSize:'12px',lineHeight:'1',padding:0}}>×</button>
                  </div>))}
                </div>
                <div style={{padding:'8px',backgroundColor:C.bg,borderRadius:'6px',textAlign:'center',fontSize:'11px',color:C.accent,fontWeight:'600'}}>+ Добавить ещё фото ({urls.length} загружено)</div>
              </div>);
            })()}
          </label>
        </div>
        <div className='mobile-actions' style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
          <button disabled={expenseSubmitting || uploading} onClick={submit} style={btnO}><Check size={14}/>{uploading ? 'Загружаем чек…' : 'Отправить'}</button>
          <button disabled={expenseSubmitting || uploading} onClick={reset} style={btnG}><X size={14}/>Отмена</button>
        </div>
        </fieldset>
      </div>
    </div>
  );
}
