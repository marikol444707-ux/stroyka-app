import React from 'react';
import { createOwnExpenseForm } from '../features/payments/paymentInitialForms';
import { readRubleInput } from '../utils/paymentMoney';
import { formatRub } from '../utils/formatMoney';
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
  canLinkStaff = false,
}) {
  const inFlight = React.useRef(false);
  const [pending, setPending] = React.useState('');
  const [staffLink, setStaffLink] = React.useState('');
  const [uncertain, setUncertain] = React.useState(false);
  const [error, setError] = React.useState('');
  const descriptionRef = React.useRef(null);
  const amountRef = React.useRef(null);
  const receiptGalleryInputRef = React.useRef(null);
  const receiptCameraInputRef = React.useRef(null);
  if (!showOwnExpenseForm) return null;

  const amount = readRubleInput(newOwnExpense.amount);
  const locked = Boolean(pending) || uncertain;
  const update = changes => {
    setError('');
    setNewOwnExpense(prev => ({...prev, ...changes}));
  };

  const reset = () => {
    setStaffLink('');
    setUncertain(false);
    setError('');
    setShowOwnExpenseForm(false);
    setNewOwnExpense(createOwnExpenseForm());
  };

  const linkStaff = async () => {
    if (!canLinkStaff || staffLink !== 'required' || inFlight.current || locked) return;
    inFlight.current = true;
    setPending('Связываем карточку…');
    setError('');
    try {
      const response = await fetch(API + '/staff/current-user-link', {method: 'POST'});
      const data = await response.json();
      if (!response.ok || response.redirected || data?.ok !== true || !(data.staffId > 0)) {
        setError(typeof data?.detail === 'string' ? data.detail : 'Проверьте карточку в разделе «Персонал».');
        return;
      }
      setStaffLink('linked');
    } catch {
      setError('Связь не подтверждена. Проверьте раздел «Персонал».');
    } finally {
      inFlight.current = false;
      setPending('');
    }
  };

  const submit = async () => {
    if (inFlight.current || locked) return;
    const description = newOwnExpense.description.trim();
    if (!description) {
      setError('Укажите, за что потрачены деньги.');
      descriptionRef.current.focus();
      return;
    }
    if (!(amount > 0)) {
      setError('Введите сумму больше нуля, например 1 250,50 ₽. После запятой можно указать до двух цифр.');
      amountRef.current.focus();
      return;
    }
    const payload = {
      category: newOwnExpense.category || 'other', description, amount,
      photoUrl: newOwnExpense.photoUrl || '', date: newOwnExpense.date || '',
    };
    if (newOwnExpense.projectId) payload.projectId = Number(newOwnExpense.projectId);

    inFlight.current = true;
    setError('');
    setStaffLink('');
    setPending('Отправляем…');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    let result;
    try {
      const response = await fetch(API + '/own-expenses', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload), signal: controller.signal,
      });
      result = await response.json().catch(() => null);
      if (!response.redirected && response.status >= 400 && response.status < 500 && response.status !== 408) {
        const detail = result?.detail || result?.error;
        if (response.status === 409 && detail === 'Сотрудник текущего пользователя не определён однозначно') {
          if (canLinkStaff) setStaffLink('required');
          setError(canLinkStaff
            ? 'Не удалось определить вашу карточку сотрудника. При привязке по почте программа создаст карточку, если её ещё нет.'
            : 'Попросите директора проверить привязку вашей карточки сотрудника в разделе «Персонал».');
          return;
        }
        setError(typeof detail === 'string' ? detail : 'Трата отклонена. Проверьте данные и повторите отправку.');
        return;
      }
      if (!response.ok || response.redirected || result?.ok !== true || !Number.isSafeInteger(result.id) || result.id <= 0) {
        throw new Error('Unconfirmed expense');
      }
    } catch {
      // The server may already have committed this expense. Never blindly retry it.
      setUncertain(true);
      setError('Нет подтверждения от сервера. Проверьте «Мои траты» по сумме и дате, чтобы не создать дубль.');
      return;
    } finally {
      clearTimeout(timeout);
      inFlight.current = false;
      setPending('');
    }
    reset();
    if (notify) notify('Трата отправлена на возмещение','myexpense');
    const saved = 'Трата №' + result.id + ' сохранена на сумму ' + formatRub(amount) + '.';
    alert(saved + ' Отправлено на возмещение.');
    try {
      await loadAll();
    } catch {
      alert(saved + ' Список не обновился. Обновите страницу.');
    }
  };

  const appendReceiptPhotos = async event => {
    const input = event.target;
    if (inFlight.current || locked || !input.files?.length) return;
    inFlight.current = true;
    setPending('Загружаем чек…');
    setError('');
    try {
      const photoUrl = await appendPhotos(newOwnExpense.photoUrl, input.files, {
        projectScoped: Boolean(newOwnExpense.projectId),
        projectId: newOwnExpense.projectId, projectName: newOwnExpense.projectName,
        context: 'own-expenses', surfaceError: true,
      });
      setNewOwnExpense(prev => ({...prev, photoUrl}));
    } catch (failure) {
      if (failure?.partialValue) {
        setNewOwnExpense(prev => ({...prev, photoUrl: failure.partialValue}));
      }
      setError(failure?.message || 'Не удалось загрузить чек. Выберите фото ещё раз.');
    } finally {
      input.value = '';
      inFlight.current = false;
      setPending('');
    }
  };

  return (
    <div style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:500,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div role="dialog" aria-modal="true" aria-label="Потратил свои деньги" className='mobile-modal'
        style={{...card,padding:'20px',display:'flex',flexDirection:'column',overflowY:'auto'}}>
        <fieldset disabled={locked} style={{padding:0,margin:0,border:0,minWidth:0,minHeight:0,overflowY:'auto'}}>
        <b style={{color:C.text,fontSize:'15px',display:'block',marginBottom:'12px'}}>💸 Потратил свои деньги</b>
        <select value={newOwnExpense.projectId||''} onChange={e=>{const project=projectOptions.find(item=>String(item.id)===e.target.value);update({projectId:e.target.value,projectName:project?.name||''});}} style={inp}><option value=''>Без объекта / личная трата</option>{projectOptions.map(proj=><option key={proj.id} value={proj.id}>{proj.name}</option>)}</select>
        <select value={newOwnExpense.category||'other'} onChange={e=>update({category:e.target.value})} style={inp}><option value=''>Категория затрат *</option>{expenseCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <label className="form-date">
          <span>За что потрачено *</span>
          <input ref={descriptionRef} placeholder="За что потрачено *" value={newOwnExpense.description}
            onChange={e => update({description: e.target.value})} style={inp}/>
        </label>
        <label className="form-date">
          <span>Сумма (₽) *</span>
          <input ref={amountRef} placeholder="Сумма (₽) *" type="text" inputMode="decimal" value={newOwnExpense.amount}
            onChange={e => update({amount: e.target.value})} style={inp}/>
        </label>
        <label className="form-date"><span>Дата расхода · дд.мм.гггг</span><input title="Дата расхода · ДД.ММ.ГГГГ" aria-label="Дата расхода" type='date' lang="ru" value={newOwnExpense.date} onChange={e=>update({date:e.target.value})} style={inp}/></label>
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
        </fieldset>
        <div style={{flexShrink:0,paddingTop:'8px',color:C.text,fontSize:'14px'}}>
          {amount > 0 && <div style={{marginBottom:6}}>Сумма траты — <b>{formatRub(amount)}</b></div>}
          {staffLink === 'linked' && <div role="status">Аккаунт связан с карточкой. Проверьте сумму и нажмите «Отправить».</div>}
          {error && <div role="alert" style={{marginBottom:8,overflowWrap:'anywhere',fontWeight:600}}>{error}</div>}
          {canLinkStaff && staffLink === 'required' && (
            <button type="button" onClick={linkStaff} disabled={locked} style={btnG}>Связать с карточкой сотрудника</button>
          )}
        </div>
        <div className='mobile-actions' style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
          <button type="button" onClick={submit} disabled={locked} style={btnO}><Check size={14}/>{pending || 'Отправить'}</button>
          <button type="button" onClick={reset} disabled={Boolean(pending)} style={btnG}><X size={14}/>{uncertain ? 'Закрыть' : 'Отмена'}</button>
        </div>
      </div>
    </div>
  );
}
