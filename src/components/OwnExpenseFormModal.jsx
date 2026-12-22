import React from 'react';
import ExpenseReceiptPhoto from './ExpenseReceiptPhoto';
import { Check, X } from 'lucide-react';

export default function OwnExpenseFormModal({
  showOwnExpenseForm,
  setShowOwnExpenseForm,
  C,
  card,
  inp,
  btnO,
  btnG,
  projectOptions,
  expenseCategories,
  newOwnExpense,
  setNewOwnExpense,
  appendPhotos,
  fileSrc,
  API,
  loadAll,
  notify,
  showInfo = false,
  validationAlert = false,
}) {
  const submittingRef = React.useRef(false);
  const [submitting, setSubmitting] = React.useState(false);
  const receiptGalleryInputRef = React.useRef(null);
  const receiptCameraInputRef = React.useRef(null);
  if (!showOwnExpenseForm) return null;

  const reset = () => {
    setShowOwnExpenseForm(false);
    setNewOwnExpense({projectId:'',projectName:'',category:'other',description:'',amount:'',photoUrl:'',date:''});
  };

  const submit = async () => {
    if (submittingRef.current) return;
    if(!newOwnExpense.description||!newOwnExpense.amount) {
      if (validationAlert) alert('Заполните: описание и сумму');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
    const payload={category:newOwnExpense.category||'other',description:newOwnExpense.description,amount:Number(newOwnExpense.amount),photoUrl:newOwnExpense.photoUrl||'',date:newOwnExpense.date||''};
    if(newOwnExpense.projectId) payload.projectId=Number(newOwnExpense.projectId);
    let response;
    try {
      response = await fetch(API+'/own-expenses',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    } catch (_error) {
      alert('Не удалось отправить трату. Проверьте соединение и повторите попытку.');
      return;
    }
    if (!response.ok) {
      const error = await response.json().catch(()=>({}));
      alert(error.detail || error.error || 'Не удалось отправить трату. Повторите попытку.');
      return;
    }
    setNewOwnExpense({projectId:'',projectName:'',category:'other',description:'',amount:'',photoUrl:'',date:''});
    setShowOwnExpenseForm(false);
    await loadAll();
    if (notify) notify('Трата отправлена на возмещение','myexpense');
    alert('Отправлено на возмещение!');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const appendReceiptPhotos = async (event) => {
    if(event.target.files&&event.target.files.length>0){
      const newCsv = await appendPhotos(newOwnExpense.photoUrl, event.target.files,{projectName:newOwnExpense.projectName,context:'own-expenses'});
      setNewOwnExpense(prev=>({...prev,photoUrl:newCsv}));
      event.target.value='';
    }
  };

  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:500,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div className='mobile-modal' style={{...card,padding:'20px',width:'340px',margin:'20px',maxHeight:'90vh',overflowY:'auto'}}>
        <b style={{color:C.text,fontSize:'15px',display:'block',marginBottom:'12px'}}>💸 Потратил свои деньги</b>
        <select value={newOwnExpense.projectId||''} onChange={e=>{const project=projectOptions.find(item=>String(item.id)===e.target.value);setNewOwnExpense({...newOwnExpense,projectId:e.target.value,projectName:project?.name||''});}} style={inp}><option value=''>Без объекта / личная трата</option>{projectOptions.map(proj=><option key={proj.id} value={proj.id}>{proj.name}</option>)}</select>
        <select value={newOwnExpense.category||'other'} onChange={e=>setNewOwnExpense({...newOwnExpense,category:e.target.value})} style={inp}><option value=''>Категория затрат *</option>{expenseCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <input placeholder='За что потрачено *' value={newOwnExpense.description} onChange={e=>setNewOwnExpense({...newOwnExpense,description:e.target.value})} style={inp}/>
        <input placeholder='Сумма (₽) *' type='number' step='any' inputMode='decimal' value={newOwnExpense.amount} onChange={e=>setNewOwnExpense({...newOwnExpense,amount:e.target.value})} style={inp}/>
        <label className="form-date"><span>Дата расхода · дд.мм.гггг</span><input title="Дата расхода · ДД.ММ.ГГГГ" aria-label="Дата расхода" type='date' value={newOwnExpense.date} onChange={e=>setNewOwnExpense({...newOwnExpense,date:e.target.value})} style={inp}/></label>
        <div style={{marginBottom:'12px'}}>
          <span style={{fontSize:'12px',color:C.textSec,display:'block',marginBottom:'6px'}}>📷 Фото чеков (можно несколько):</span>
          <div>
            <input ref={receiptGalleryInputRef} type='file' accept='image/*' multiple style={{display:'none'}} onChange={appendReceiptPhotos}/>
            <input ref={receiptCameraInputRef} type='file' accept='image/*' multiple capture='environment' style={{display:'none'}} onChange={appendReceiptPhotos}/>
            {(()=>{const urls=(newOwnExpense.photoUrl||'').split(',').filter(Boolean);
              if (urls.length===0) return (<div onClick={()=>receiptGalleryInputRef.current?.click()} role='button' tabIndex={0} onKeyDown={event=>{ if(event.key==='Enter' || event.key===' ') receiptGalleryInputRef.current?.click(); }} style={{border:'2px dashed '+C.border,borderRadius:'8px',padding:'16px',textAlign:'center',color:C.textMuted,fontSize:'12px',cursor:'pointer'}}>📷 Нажмите чтобы добавить фото<br/><span style={{fontSize:'10px'}}>можно несколько за раз</span></div>);
              return (<div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(80px,1fr))',gap:'6px',marginBottom:'8px'}}>
                  {urls.map((u,i)=>(<div key={i} style={{position:'relative'}}>
                    <ExpenseReceiptPhoto url={u} fileSrc={fileSrc} style={{width:'100%',height:'80px',objectFit:'cover',borderRadius:'6px',border:'1px solid '+C.border}}/>
                    <button aria-label="Убрать из списка" title="Убрать из списка" type='button' onClick={(ev)=>{ev.preventDefault();ev.stopPropagation();const rem=urls.filter((_,j)=>j!==i).join(',');setNewOwnExpense(prev=>({...prev,photoUrl:rem}));}} style={{position:'absolute',top:'2px',right:'2px',background:'rgba(220,38,38,0.9)',color:'white',border:'none',borderRadius:'50%',width:'20px',height:'20px',cursor:'pointer',fontSize:'12px',lineHeight:'1',padding:0}}>×</button>
                  </div>))}
                </div>
                <div style={{padding:'8px',backgroundColor:C.bg,borderRadius:'6px',textAlign:'center',fontSize:'11px',color:C.accent,fontWeight:'600'}}>+ Добавить ещё фото ({urls.length} загружено)</div>
              </div>);
            })()}
            <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginTop:'8px'}}>
              <button type='button' onClick={()=>receiptGalleryInputRef.current?.click()} style={{...btnG,justifyContent:'center'}}>🖼️ Галерея</button>
              <button type='button' onClick={()=>receiptCameraInputRef.current?.click()} style={{...btnG,justifyContent:'center'}}>📷 Камера</button>
            </div>
          </div>
        </div>
        {showInfo&&(<div style={{padding:'10px',backgroundColor:C.infoLight,border:'1.5px solid '+C.infoBorder,borderRadius:'8px',marginBottom:'10px',fontSize:'12px',color:C.text}}>
          ℹ️ После отправки трата попадёт бухгалтеру/директору на возмещение.
        </div>)}
        <div className='mobile-actions' style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
          <button onClick={submit} disabled={submitting} style={btnO}><Check size={14}/>Отправить</button>
          <button onClick={reset} style={btnG}><X size={14}/>Отмена</button>
        </div>
      </div>
    </div>
  );
}
