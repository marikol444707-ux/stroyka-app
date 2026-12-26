import { askText } from '../utils/actionDialogs';
import { confirmAction } from '../utils/actionDialogs';
import React from 'react';
import ExpenseReceiptPhoto from './ExpenseReceiptPhoto';
import { X } from 'lucide-react';
import { formatRub } from '../utils/formatMoney';

export default function ReimburseModal({
  showReimburseModal,
  setShowReimburseModal,
  C,
  card,
  btnG,
  btnO,
  btnR,
  ownExpenses,
  manualExpenses = [],
  warehouseInvoices = [],
  staff,
  roleLabels,
  expenseCategories,
  fileSrc,
  setShowPhotoModal,
  API,
  loadAll,
}) {
  const pendingRef = React.useRef(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [needsRefresh, setNeedsRefresh] = React.useState(false);
  const [links, setLinks] = React.useState({});
  const locked = saving || needsRefresh;
  if (!showReimburseModal) return null;

  const sameProject = (row, expense) => {
    const company = Number(expense.companyId ?? expense.company_id);
    const rowCompany = Number(row.companyId ?? row.company_id);
    if (company > 0 && rowCompany > 0 && company !== rowCompany) return false;
    const expenseProject = Number(expense.projectId);
    const rowProject = Number(row.projectId ?? row.project_id);
    if (expenseProject > 0 && rowProject > 0) return expenseProject === rowProject;
    const expenseName = String(expense.projectName || '').trim();
    const rowName = String(row.project || row.projectName || '').trim();
    return Boolean(expenseName) && expenseName === rowName;
  };
  const sameAmount = (left, right) => Math.round(Number(left || 0) * 100) === Math.round(Number(right || 0) * 100);
  const cancelled = row => ['Аннулирована', 'Отклонено', 'Отклонена'].includes(String(row.status || '').trim());
  const validId = id => Number.isSafeInteger(id) && id > 0;
  // A project name or an equal amount alone cannot identify a direct expense.
  const expenseCandidates = expense => (manualExpenses || []).filter(row => (
    validId(row.id) && !cancelled(row) && !row.ownExpenseId && !row.own_expense_id && row.source !== 'own_expense'
    && validId(expense.companyId) && (row.companyId ?? row.company_id) === expense.companyId
    && validId(expense.projectId) && (row.projectId ?? row.project_id) === expense.projectId
    && Number(expense.amount) > 0 && sameAmount(row.amount, expense.amount)
  ));
  const invoiceCandidates = (expense) => (warehouseInvoices || []).filter(row => (
    !cancelled(row)
    && sameProject(row, expense) && sameAmount(row.totalWithVat ?? row.total_with_vat, expense.amount)
  ));

  const linkKey = e => JSON.stringify([e.companyId, e.id, e.projectId, e.amount, e.linkedExpenseId, e.linkedWarehouseInvoiceId]);
  const storedLink = e => {
    if (e.linkedWarehouseInvoiceId) return 'Приход №' + e.linkedWarehouseInvoiceId;
    if (e.linkedExpenseId) return 'Расход №' + e.linkedExpenseId;
    return '';
  };
  const pending = (ownExpenses||[]).filter(e=>e.status==='Ожидает');
  const byEmp = new Map();
  pending.forEach(e=>{
    const key = e.employeeId ? `${e.companyId}:${e.employeeId}` : `expense:${e.id}`;
    if (!byEmp.has(key)) byEmp.set(key, {name:e.employeeName||'—', empId:e.employeeId, companyId:e.companyId, items:[], total:0});
    const g = byEmp.get(key);
    g.items.push(e);
    g.total += Number(e.amount||0);
  });

  const roleOf = (g) => {
    const person = (staff || []).find(item => Number(g.empId) > 0 && Number(item.id) === Number(g.empId)
      && Number(item.companyId) === Number(g.companyId));
    return person?.accessRole || person?.role || '';
  };
  const priority = (r)=> r==='директор'?0 : r==='зам_директора'?1 : r==='бухгалтер'?2 : r==='прораб'?3 : 4;
  const groups = Array.from(byEmp.values()).sort((a,b)=>priority(roleOf(a))-priority(roleOf(b)));
  const grandTotal = pending.reduce((s,e)=>s+Number(e.amount||0),0);

  const refreshList = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setSaving(true);
    try {
      await loadAll();
      setNeedsRefresh(false);
      setError('');
    } catch {
      setError('Не удалось обновить траты и расходы объекта. Проверьте соединение и обновите список.');
    } finally {
      pendingRef.current = false;
      setSaving(false);
    }
  };

  const changeExpenseStatus = async (expense, status, rejectionReason) => {
    if (pendingRef.current || needsRefresh) return;
    pendingRef.current = true;
    setSaving(true);
    setError('');
    let confirmed = false;
    try {
      const selected = links[linkKey(expense)] || '';
      const payload = {status, rejectionReason};
      if (status === 'Возмещено' && selected.startsWith('expense:')) payload.linkedExpenseId = Number(selected.slice(8));
      if (status === 'Возмещено' && selected.startsWith('invoice:')) payload.linkedWarehouseInvoiceId = Number(selected.slice(8));
      const response = await fetch(API+'/own-expenses/'+expense.id, {
        method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
      });
      const body = await response.json().catch(() => null);
      if (!response.redirected && response.status >= 400 && response.status < 500 && response.status !== 408) {
        setError(body?.detail?.message || (typeof body?.detail === 'string' ? body.detail : 'Не удалось изменить статус траты'));
        setNeedsRefresh(response.status === 409 || response.status === 404);
        return;
      }
      confirmed = response.ok && !response.redirected && body?.ok === true;
      if (!confirmed) throw new Error('Unconfirmed review');
      await loadAll();
    } catch {
      const saved = status === 'Возмещено' ? 'Возмещение сохранено.' : 'Трата отклонена.';
      setNeedsRefresh(true);
      setError(confirmed
        ? saved + ' Список и суммы не обновились. Обновите список.'
        : 'Нет подтверждения от сервера. Обновите список и проверьте статус траты перед повтором.');
    } finally {
      pendingRef.current = false;
      setSaving(false);
    }
  };
  const approveExpense = async expense => {
    if (!(await confirmAction('Подтвердить возмещение ' + formatRub(expense.amount) + ' сотруднику «' + (expense.employeeName || '—') + '»?'))) return;
    return changeExpenseStatus(expense, 'Возмещено');
  };
  const rejectExpense = async expense => {
    const reason = (await askText('Почему отклоняете трату? Сотрудник увидит объяснение.', ''));
    if (reason === null) return;
    if (!reason.trim() || reason.trim().length > 1000) {
      setError('Укажите причину отклонения до 1000 символов');
      return;
    }
    await changeExpenseStatus(expense, 'Отклонено', reason.trim());
  };

  return (
    <div onClick={()=>{if (!saving) setShowReimburseModal(false);}} style={{position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.55)',zIndex:1700,display:'flex',alignItems:'center',justifyContent:'center',boxSizing:'border-box',paddingTop:'max(20px, var(--safe-top))',paddingRight:'max(20px, var(--safe-right))',paddingBottom:'max(20px, var(--safe-bottom))',paddingLeft:'max(20px, var(--safe-left))'}}>
      <div onClick={e=>e.stopPropagation()} style={{...card,padding:'20px',width:'min(560px,100%)',maxHeight:'85vh',overflowY:'auto'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'14px'}}>
          <b style={{color:C.text,fontSize:'16px'}}>💰 Возмещения сотрудникам</b>
          <button disabled={saving} aria-label="Закрыть" title="Закрыть" onClick={()=>{if (!saving) setShowReimburseModal(false);}} style={{...btnG,padding:'4px 10px'}}><X size={14}/></button>
        </div>
        {error && <p role="alert" style={{color:C.danger}}>{error}</p>}
        {needsRefresh && <button type="button" disabled={saving} onClick={refreshList} style={btnG}>Обновить список</button>}
        {pending.length===0 ? (
          <p style={{color:C.textMuted,textAlign:'center',padding:'20px',fontSize:'13px'}}>Нет трат на возмещении</p>
        ) : (<>
          <div style={{padding:'10px 12px',backgroundColor:C.warningLight,border:'1.5px solid '+C.warningBorder,borderRadius:'8px',marginBottom:'10px',fontSize:'12px',color:C.text}}>
            💰 Всего к возмещению: <b>{formatRub(grandTotal)}</b> · {pending.length} трат, {groups.length} сотр.
          </div>
          {groups.map((g,i)=>{
            const r = roleOf(g);
            const label = roleLabels[r] || r || 'сотрудник';
            const isLead = r==='директор'||r==='зам_директора';
            return (
              <div key={i} style={{...card,padding:'10px 12px',marginBottom:'8px',backgroundColor:C.bg,borderLeft:'4px solid '+(isLead?C.accent:C.warning)}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'8px'}}>
                  <div>
                    <b style={{color:C.text,fontSize:'13px'}}>{g.name}</b>
                    <span style={{fontSize:'11px',color:C.textSec,marginLeft:'8px'}}>{label}</span>
                  </div>
                  <b style={{color:isLead?C.accent:C.warning,fontSize:'14px'}}>{formatRub(g.total)}</b>
                </div>
                {g.items.map(e => {
                  const key = linkKey(e);
                  const expenses = expenseCandidates(e).filter(row => Number(row.id) !== Number(e.linkedExpenseId));
                  const invoices = invoiceCandidates(e).filter(row => Number(row.id) !== Number(e.linkedWarehouseInvoiceId));
                  const annulled = e.linkedWarehouseInvoiceId && (warehouseInvoices || []).some(row =>
                    Number(row.id) === Number(e.linkedWarehouseInvoiceId) && cancelled(row));
                  const saved = storedLink(e);
                  const choice = links[key] || '';
                  const hasOptions = expenses.length > 0 || invoices.length > 0;
                  const stale = choice && choice !== 'separate' &&
                    !expenses.some(row => 'expense:' + row.id === choice) &&
                    !invoices.some(row => 'invoice:' + row.id === choice);
                  const mustChoose = stale || (!choice && (annulled || (!saved && hasOptions)));
                  const selected = stale ? 'stale' : choice || '';
                  const original = expenses.find(row => 'expense:' + row.id === selected);
                  return (
                  <div key={e.id} style={{padding:'8px 10px',backgroundColor:C.bgWhite,borderRadius:'6px',marginBottom:'4px',display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'8px',flexWrap:'wrap'}}>
                    <div style={{flex:'1 1 180px',minWidth:0,overflowWrap:'anywhere'}}>
                      <p style={{color:C.text,margin:0,fontSize:'12px',fontWeight:'600'}}>{e.description}</p>
                      <p style={{color:C.textMuted,margin:'2px 0 0',fontSize:'11px'}}>{(e.projectName?'🏗 '+e.projectName+' · ':'')+(e.date||'')+(e.category?' · '+(expenseCategories.find(c=>c.id===e.category)?.label||e.category):'')}</p>
                      {(()=>{const urls=(e.photoUrl||'').split(',').filter(Boolean);if(urls.length===0) return null;return (<div style={{display:'flex',gap:'3px',marginTop:'4px',flexWrap:'wrap'}}>{urls.map((u,i)=>(<ExpenseReceiptPhoto key={i} url={u.trim()} fileSrc={fileSrc} onOpen={setShowPhotoModal} style={{width:'40px',height:'40px',borderRadius:'4px',objectFit:'cover',cursor:'pointer',border:'1px solid '+C.border}}/>))}</div>);})()}
                      {saved && <p style={{marginTop:6,fontSize:12}}>
                        {saved}{annulled ? ' · Документ недействителен' : ' · Уже учтено'}
                      </p>}
                      {annulled && !hasOptions && <p role="status">Нет подходящей замены. Проверьте документы и обновите список.</p>}
                      {(hasOptions || stale) && (
                        <label style={{display:'block',marginTop:6,fontSize:11,color:C.textSec}}>
                          {saved ? 'Заменить основание' : mustChoose ? 'Выберите основание или отдельный расход' : 'Связать с уже учтённой покупкой'}
                          <select aria-label={'Связь для траты '+e.id} disabled={locked} value={selected}
                            onChange={event => {
                              const value = event.target.value;
                              setLinks(prev => ({...prev, [key]: value}));
                            }}
                            style={{display:'block',width:'100%',marginTop:4}}>
                            {stale && <option value="stale" disabled>Выберите заново</option>}
                            {saved ? (
                              <option value="" disabled={Boolean(annulled)}>
                                {annulled ? 'Выберите замену' : 'Сохранить текущую связь'}
                              </option>
                            ) : <>
                              {mustChoose && !stale && <option value="" disabled>Сверьте чек с документом</option>}
                              <option value="separate">Не связывать — это отдельный расход</option>
                            </>}
                            {expenses.map(row => (
                              <option key={'expense-'+row.id} value={'expense:'+row.id}>
                                Расход №{row.id} · {row.date && row.date + ' · '}{row.note || row.category || 'без описания'}
                              </option>
                            ))}
                            {invoices.map(row => (
                              <option key={'invoice-'+row.id} value={'invoice:'+row.id}>
                                Приход №{row.id} · {row.number || row.supplierName || 'накладная'}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {original && <div style={{fontSize:12,marginTop:6,color:C.text}}>
                        Оригинал расхода №{original.id} · {original.date || 'Дата не указана'} · {formatRub(original.amount)}
                        <div>{original.note || original.category || 'Без описания'}</div>
                        {String(original.photoUrl || '').split(',').map(url => url.trim()).filter(Boolean).map((url, i) => (
                          <ExpenseReceiptPhoto key={i} url={url} fileSrc={fileSrc} onOpen={setShowPhotoModal}
                            style={{width:48,height:48,objectFit:'cover',borderRadius:4,cursor:'pointer',marginRight:4}}/>
                        ))}
                      </div>}
                    </div>
                    <div style={{textAlign:'right',display:'flex',flexWrap:'wrap',gap:'8px',alignItems:'center'}}>
                      <b style={{color:C.warning,fontSize:'13px'}}>{formatRub(Number(e.amount||0))}</b>
                      <button disabled={locked || mustChoose} onClick={()=>approveExpense(e)} style={{...btnO,padding:'3px 10px',fontSize:'11px'}}>Возместить</button>
                      <button disabled={locked} onClick={()=>rejectExpense(e)} style={{...btnR,padding:'3px 10px',fontSize:'11px'}}>Отклонить</button>
                    </div>
                  </div>
                  );
                })}
              </div>
            );
          })}
        </>)}
      </div>
    </div>
  );
}
