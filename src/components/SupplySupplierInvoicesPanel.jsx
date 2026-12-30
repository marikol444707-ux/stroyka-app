import RecordPaymentButton from './common/RecordPaymentButton';
import { formatRuDate } from '../utils/ruDate';
import { ruCount } from '../utils/ruPlural';
import { readRubleInput } from '../utils/paymentMoney';
import DirectDeliveryPlan from '../features/supply/DirectDeliveryPlan';
import SubmitButton from './common/SubmitButton';
import { checkedWrite } from '../utils/checkedWrite';
import { askText } from '../utils/actionDialogs';
import { confirmAction } from '../utils/actionDialogs';
import React from 'react';
import InvoiceDeliveryProgress from '../features/supply/InvoiceDeliveryProgress';
import SupplierPaymentButton from '../features/supplier-payments/SupplierPaymentButton';
import { Check, ChevronDown, ChevronUp, FileCheck2, Plus, Search, Trash2 } from 'lucide-react';
import { API } from '../api';
import { createSupplierInvoiceForm } from '../features/supply/supplyInitialForms';
import { groupSuppliers } from '../utils/supplierUtils';
import { invoicePaymentRequisitesLabel } from '../utils/supplyUtils';
import { formatRub } from '../utils/formatMoney';
import { supplierInvoiceSettlement } from '../utils/supplierInvoiceSettlement';
import SupplierInvoiceContractChoice from '../features/supply/SupplierInvoiceContractChoice';

function InvoiceApproval({ invoice, total, approve, btnGr, btnG }) {
  const [state, setState] = React.useState('idle');
  const [error, setError] = React.useState('');
  const busy = state === 'saving';
  const button = { ...btnGr, minHeight:44, padding:'8px 12px', fontSize:13 };
  if (state === 'idle') return <button type="button" style={button} onClick={()=>setState('confirm')}>Утвердить счёт</button>;
  if (state === 'saved') return <span role="status">Счёт утверждён. Обновите список.</span>;
  const name = String(invoice.supplierName || '').trim();
  const supplier = !name ? 'поставщика' : /[«»"“”]/.test(name) ? name : `«${name}»`;
  const cancel = () => { if (!busy) { setError(''); setState('idle'); } };
  const confirm = async () => {
    if (busy) return;
    setError('');
    setState('saving');
    try {
      await approve(invoice);
      setState('saved');
    } catch (e) {
      setError(e.message || 'Не удалось утвердить счёт');
      setState('confirm');
    }
  };
  return (
    <div role="group" aria-label="Утверждение счёта" style={{maxWidth:'100%',overflowWrap:'anywhere'}} onKeyDown={e=>{if(e.key==='Escape')cancel();}}>
      <p role="status">Утвердить счёт № {invoice.invoiceNumber} от {supplier} на {formatRub(total)}?</p>
      {error && <p role="alert">{error}</p>}
      <p style={{fontSize:13, lineHeight:1.45}}>
        Для оплаты накладной нужно её фото. Если его нет, откройте «Бухгалтерия» → «Входящие документы» и нажмите «Добавить фото» у накладной.
      </p>
      <div style={{alignItems:'center',display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" disabled={busy} onClick={cancel} style={{...btnG,minHeight:44}}>Отмена</button>
        <button type="button" disabled={busy} onClick={confirm} style={button}>{busy ? 'Утверждаем…' : 'Подтвердить'}</button>
      </div>
    </div>
  );
}

const invoiceDebt = invoice => ['Утверждён','Частично оплачен'].includes(invoice.status)
  ? supplierInvoiceSettlement(invoice).debt : 0;

function SupplySupplierInvoicesPanel({
  C,
  card,
  inp,
  btnO,
  btnG,
  btnGr,
  btnR,
  badge,
  user,
  suppliers,
  projects,
  supplierInvoices,
  supplyDeliveries,
  supplyRequests,
  supplierOffers,
  newSupplierInvoice,
  setNewSupplierInvoice,
  listSearch,
  setListSearch,
  deliveryPlanning,
  expandedProject,
  setExpandedProject,
  canPay,
  companyContext,
  matchSearch,
  loadAll,
}) {
  const today = () => new Date().toISOString().split('T')[0];

  const filtered = (supplierInvoices || []).filter(invoice =>
    matchSearch(listSearch, invoice.supplierName, invoice.invoiceNumber, invoice.projectName, invoice.workPackage, invoice.description)
  );
  const pending = filtered.filter(invoice=>invoice.status==='На утверждении');
  const approved = filtered.filter(invoice=>invoice.status==='Утверждён'||invoice.status==='Частично оплачен');
  const paid = filtered.filter(invoice=>invoice.status==='Оплачен');
  const totalPending = pending.reduce((sum, invoice)=>sum+Number(invoice.effectiveAmount ?? invoice.amount ?? 0),0);
  const totalDebt = approved.reduce((sum, invoice)=>sum+invoiceDebt(invoice),0);
  const supplierOptions = React.useMemo(() => groupSuppliers(suppliers), [suppliers]);

  const byProject = {};
  filtered.forEach(invoice=>{
    const projectName = invoice.projectName || 'Без объекта';
    if (!byProject[projectName]) byProject[projectName] = [];
    byProject[projectName].push(invoice);
  });
  const projectNames = Object.keys(byProject).sort();

  const openNewInvoice = () => {
    setNewSupplierInvoice(createSupplierInvoiceForm());
  };

  const saveInvoice = async () => {
    if(!newSupplierInvoice.supplierName||!newSupplierInvoice.invoiceNumber||!newSupplierInvoice.amount){
      alert('Заполните: поставщик, № счёта, сумма');
      return;
    }
    const amount = readRubleInput(newSupplierInvoice.amount);
    const vatAmount = readRubleInput(newSupplierInvoice.vatAmount || 0);
    if (!(amount > 0) || vatAmount === null || vatAmount > amount) {
      alert('Проверьте сумму счёта и НДС. Укажите рубли с точностью до копейки.');
      return;
    }
    const bindingsOn = process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED === 'true';
    if (bindingsOn && newSupplierInvoice.supplierId) {
      if (newSupplierInvoice.contractChoiceLoading) {
        alert('Дождитесь загрузки договора поставщика.');
        return;
      }
      if (newSupplierInvoice.contractChoiceError) {
        alert(newSupplierInvoice.contractChoiceError);
        return;
      }
      if ((newSupplierInvoice.contractChoiceCount || 0) > 1 && !newSupplierInvoice.contractVersionId) {
        alert('Есть проверенные договоры с этой фирмой. Выберите один для счёта.');
        return;
      }
    }
    const payload = {
        ...newSupplierInvoice,
        projectName:'',
        workPackage:'',
        amount,
        vatAmount,
        status:'На утверждении',
    };
    delete payload.contractChoiceLoading;
    delete payload.contractChoiceError;
    delete payload.contractChoiceCount;
    if (!bindingsOn || !payload.contractVersionId) delete payload.contractVersionId;
    const companyId = companyContext?.selectedCompanyId;
    const res = await fetch(API+'/supplier-invoices',{
      method:'POST',
      credentials:'include',
      headers:{
        'Content-Type':'application/json',
        ...(companyId ? {'X-Company-Id':String(companyId),'X-Company-Mode':'company'} : {}),
      },
      body:JSON.stringify(payload),
    });
    const data = await res.json().catch(()=>({}));
    if(!res.ok || data.detail || data.error){
      alert('Ошибка: '+(data.detail||data.error||'не удалось сохранить счёт'));
      return;
    }
    await loadAll();
    setNewSupplierInvoice(null);
  };

  const approveInvoice = async invoice => {
    const response = await fetch(API+'/supplier-invoices/'+invoice.id,{
      method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({status:'Утверждён',approvedBy:user.name,approvedAt:today()}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.detail || 'Не удалось утвердить счёт');
    }
    try { await loadAll(); } catch { alert('Счёт утверждён. Не удалось обновить список. Обновите страницу.'); }
  };

  const payInvoice = async (invoice, total, paidAmount, owe, setStep) => {
    if(!(await confirmAction('Деньги уже перечислены поставщику через банк? Программа только зафиксирует выполненную оплату.'))) return;
    setStep('Укажите сумму…');
    const ans = (await askText('Зафиксировать уже оплаченную сумму (₽). Остаток: '+formatRub(owe), String(owe)));
    if(!ans) return;
    const sum = readRubleInput(ans);
    if(!(sum>0)||sum>owe){
      alert('Сумма должна быть от 0,01 ₽ до '+formatRub(owe));
      return;
    }
    const newPaid = (Math.round(paidAmount*100) + Math.round(sum*100)) / 100;
    const newStatus = newPaid >= total ? 'Оплачен' : 'Частично оплачен';
    setStep('Сохраняем…');
    const payRes = await fetch(API+'/supplier-invoices/'+invoice.id,{
      method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        status:newStatus,
        paidAmount:newPaid,
        paidBy:user.name,
        paidAt:today(),
        paidNote:'Оплачено '+formatRub(sum),
      }),
    });
    const payData = await payRes.json().catch(()=>({}));
    if(!payRes.ok || payData.detail || payData.error){
      alert('Оплата не проведена: '+(payData.detail||payData.error||'сервер отклонил оплату'));
      return;
    }
    if(invoice.projectName){
      if (!await checkedWrite(API+'/project-payments',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          projectName:invoice.projectName,
          workPackage:invoice.workPackage || '',
          amount:sum,
          note:'Оплата счёта '+invoice.supplierName+' №'+invoice.invoiceNumber+(invoice.workPackage?' · '+invoice.workPackage:''),
          date:today(),
          paidBy:user.name,
        }),
      })) return false;
    }
    await loadAll();
  };

  const deleteInvoice = async (invoice) => {
    if(!(await confirmAction('Удалить?'))) return;
    if (!await checkedWrite(API+'/supplier-invoices/'+invoice.id,{method:'DELETE'})) return false;
    await loadAll();
  };

  const invoiceBadge = (invoice) => badge(
    invoice.status==='Оплачен'?C.success:invoice.status==='Частично оплачен'?C.warning:invoice.status==='Утверждён'?C.accent:C.warning,
    invoice.status==='Оплачен'?C.successLight:invoice.status==='Частично оплачен'?C.warningLight:invoice.status==='Утверждён'?C.accentLight:C.warningLight,
    invoice.status==='Оплачен'?C.successBorder:invoice.status==='Частично оплачен'?C.warningBorder:invoice.status==='Утверждён'?C.accentBorder:C.warningBorder
  );

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',flexWrap:'wrap',gap:'8px'}}>
        <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>📥 Входящие счета от поставщиков</b>
        <button onClick={openNewInvoice} style={btnO}><Plus size={14}/>Новый счёт</button>
      </div>

      {newSupplierInvoice&&(
        <div style={{...card,padding:'16px',marginBottom:'14px',backgroundColor:C.bg}}>
          <div style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'10px 12px',borderRadius:'8px',backgroundColor:C.infoLight||C.accentLight,border:'1px solid '+(C.infoBorder||C.accentBorder||C.border),marginBottom:'10px'}}>
            <FileCheck2 size={18} style={{color:C.info||C.accent,marginTop:'1px',flexShrink:0}}/>
            <div>
              <b style={{display:'block',color:C.text,fontSize:'12px',marginBottom:'2px'}}>Ручной счёт без привязки к объекту</b>
              <p style={{color:C.textSec,fontSize:'11px',margin:0,lineHeight:1.35}}>
                Счета по объектам создаются из утверждённого КП в заявке снабжения. Так сумма, поставка, накладная и контроль материалов остаются связаны со сметой.
              </p>
            </div>
          </div>
          <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
            <select value={newSupplierInvoice.supplierId ? String(newSupplierInvoice.supplierId) : ''} onChange={e=>{const supplier=supplierOptions.find(s=>String(s.id)===e.target.value);setNewSupplierInvoice({...newSupplierInvoice,supplierName:supplier?supplier.name:'',supplierId:supplier?supplier.id:null,contractVersionId:null,contractChoiceCount:0,contractChoiceLoading:Boolean(supplier),contractChoiceError:''});}} style={{...inp,marginBottom:0}}>
              <option value=''>Поставщик *</option>
              {supplierOptions.map(supplier=><option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
            </select>
            <input placeholder='№ счёта *' value={newSupplierInvoice.invoiceNumber} onChange={e=>setNewSupplierInvoice({...newSupplierInvoice,invoiceNumber:e.target.value})} style={{...inp,marginBottom:0}}/>
            <label className="form-date"><span>Дата счёта · дд.мм.гггг</span><input title="Дата счёта · ДД.ММ.ГГГГ" aria-label="Дата счёта" type='date' value={newSupplierInvoice.invoiceDate} onChange={e=>setNewSupplierInvoice({...newSupplierInvoice,invoiceDate:e.target.value})} style={{...inp,marginBottom:0}}/></label>
            <input placeholder='Сумма с НДС (₽) *' type='text' inputMode='decimal' value={newSupplierInvoice.amount} onChange={e=>setNewSupplierInvoice({...newSupplierInvoice,amount:e.target.value})} style={{...inp,marginBottom:0}}/>
            <input placeholder='В т.ч. НДС (₽)' type='text' inputMode='decimal' value={newSupplierInvoice.vatAmount} onChange={e=>setNewSupplierInvoice({...newSupplierInvoice,vatAmount:e.target.value})} style={{...inp,marginBottom:0}}/>
          </div>
          <textarea placeholder='Описание (за что счёт)' value={newSupplierInvoice.description} onChange={e=>setNewSupplierInvoice({...newSupplierInvoice,description:e.target.value})} style={{...inp,minHeight:'50px',marginBottom:'8px'}}/>
          {newSupplierInvoice.supplierId && companyContext?.selectedCompanyId && <SupplierInvoiceContractChoice
            API={API} userId={user.id} companyId={companyContext.selectedCompanyId} supplierId={newSupplierInvoice.supplierId}
            onChange={contractVersionId=>setNewSupplierInvoice(current=>current?{...current,contractVersionId}:current)}
            onStatus={status=>setNewSupplierInvoice(current=>current?{...current,contractChoiceLoading:status.loading,contractChoiceCount:status.count,contractChoiceError:status.error}:current)}
          />}
          <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
            <SubmitButton onClick={saveInvoice} style={btnO}><Check size={14}/>Сохранить</SubmitButton>
            <button onClick={()=>setNewSupplierInvoice(null)} style={btnG}>Отмена</button>
          </div>
        </div>
      )}

      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:'10px',marginBottom:'14px'}}>
        <div style={{...card,padding:'12px',backgroundColor:C.warningLight}}><p style={{color:C.warning,fontSize:'11px',margin:'0 0 4px'}}>На утверждении</p><b style={{color:C.warning,fontSize:'15px'}}>{pending.length+' · '+formatRub(totalPending)}</b></div>
        <div style={{...card,padding:'12px',backgroundColor:C.accentLight}}><p style={{color:C.accent,fontSize:'11px',margin:'0 0 4px'}}>К оплате</p><b style={{color:C.accent,fontSize:'15px'}}>{approved.length}</b></div>
        {totalDebt>0&&<div style={{...card,padding:'12px',backgroundColor:C.dangerLight}}><p style={{color:C.danger,fontSize:'11px',margin:'0 0 4px'}}>⚠️ Долг по счетам</p><b style={{color:C.danger,fontSize:'15px'}}>{formatRub(totalDebt)}</b></div>}
        <div style={{...card,padding:'12px',backgroundColor:C.successLight}}><p style={{color:C.success,fontSize:'11px',margin:'0 0 4px'}}>Оплачены</p><b style={{color:C.success,fontSize:'15px'}}>{paid.length}</b></div>
      </div>

      <div style={{position:'relative',marginBottom:'12px'}}>
        <Search size={13} aria-hidden="true" style={{position:'absolute',pointerEvents:'none',left:'10px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
        <input aria-label="Поиск по счетам поставщиков" placeholder='Поиск по поставщику, № счёта, объекту' value={listSearch} onChange={e=>setListSearch(e.target.value)} style={{...inp,marginBottom:0,paddingLeft:'30px',fontSize:'12px',padding:'6px 8px 6px 30px'}}/>
      </div>

      {filtered.length===0 ? (
        <div style={{...card,padding:'30px',textAlign:'center',color:C.textMuted}}>Счетов нет</div>
      ) : projectNames.map(projectName=>{
        const list = byProject[projectName];
        const sumTotal = list.reduce((sum, invoice)=>sum+Number(invoice.effectiveAmount ?? invoice.amount ?? 0),0);
        const sumPaid = list.reduce((sum, invoice)=>sum+Number(invoice.paidAmount||0),0);
        const sumDebt = list.reduce((sum, invoice)=>sum+invoiceDebt(invoice),0);
        const isOpen = expandedProject==='sup-'+projectName;
        return (
          <div key={projectName} style={{...card,marginBottom:'10px'}}>
            <div style={{padding:'12px 14px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:'8px'}} onClick={()=>setExpandedProject(isOpen?null:'sup-'+projectName)}>
              <div>
                <b style={{color:C.text,fontSize:'13px'}}>🏗 {projectName}</b>
                <p style={{color:C.textSec,margin:'2px 0',fontSize:'11px'}}>{ruCount(list.length, 'счёт', 'счета', 'счетов')+' · итого '+formatRub(sumTotal)+(sumPaid>0?' · оплачено '+formatRub(sumPaid):'')}</p>
              </div>
              <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
                {sumDebt>0&&<b style={{color:C.danger,fontSize:'13px'}}>{'⚠️ Долг '+formatRub(sumDebt)}</b>}
                {isOpen?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
              </div>
            </div>
            {isOpen&&(
              <div style={{borderTop:'1px solid '+C.border}}>
                {list.map(invoice=>{
                  const settlement = supplierInvoiceSettlement(invoice);
                  const total = settlement.effective;
                  const paidAmount = settlement.paid;
                  const owe = settlement.debt;
                  const requisitesLabel = invoicePaymentRequisitesLabel(invoice);
                  return (
                    <div key={invoice.id} style={{padding:'12px 14px',borderBottom:'1px solid '+C.border,borderLeft:'3px solid '+(invoice.status==='Оплачен'?C.success:owe>0&&paidAmount>0?C.warning:invoice.status==='Утверждён'?C.accent:C.warning),marginLeft:'10px'}}>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap'}}>
                        <div style={{flex:1,minWidth:'200px'}}>
                          <b style={{color:C.text,fontSize:'13px'}}>{invoice.supplierName+' · № '+invoice.invoiceNumber}</b>
                          <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{formatRuDate(invoice.invoiceDate)+(invoice.projectName?' · 🏗 '+invoice.projectName:'')+(invoice.description?' · '+invoice.description:'')}</p>
                          {(invoice.offerId||invoice.offer_id)&&<p style={{color:C.accent,margin:'2px 0',fontSize:'11px'}}>📨 Создан по выигранному КП #{invoice.offerId||invoice.offer_id}{invoice.materialName?' · '+invoice.materialName:''}{invoice.paymentTerms?' · условия: '+invoice.paymentTerms:''}</p>}
                          {!(invoice.offerId||invoice.offer_id)&&invoice.paymentTerms&&<p style={{color:C.accent,margin:'2px 0',fontSize:'11px'}}>условия: {invoice.paymentTerms}</p>}
                          {requisitesLabel&&<p style={{color:invoice.paymentRequisites?C.success:C.warning,margin:'2px 0',fontSize:'11px'}}>🏦 {requisitesLabel}</p>}
                          {deliveryPlanning && <DirectDeliveryPlan {...deliveryPlanning} invoice={invoice}
                            invoices={supplierInvoices} companyContext={companyContext} projects={projects}
                            user={user} C={C} inp={inp} btnG={btnG} />}
                          {invoice.workPackage&&<p style={{color:C.textSec,margin:'2px 0',fontSize:'11px'}}>📁 Раздел сметы: {invoice.workPackage}</p>}
                          <div style={{display:'flex',gap:'10px',marginTop:'4px',flexWrap:'wrap'}}>
                            <span style={{fontSize:'12px',color:C.text}}>{'Сумма: '+formatRub(total)}</span>
                            {paidAmount>0&&<span style={{fontSize:'12px',color:C.success}}>{'Оплачено: '+formatRub(paidAmount)}</span>}
                            {Number(invoice.creditAmount)>0&&<span style={{fontSize:'12px',color:C.textSec}}>Исходный счёт: {formatRub(Number(invoice.amount))} · Уменьшение: {formatRub(Number(invoice.creditAmount))}</span>}
                            {Number(invoice.overpaidAmount)>0&&<span style={{fontSize:'12px',color:C.warning}}>Переплата: {formatRub(Number(invoice.overpaidAmount))}</span>}
                            {invoiceDebt(invoice)>0&&paidAmount>0&&<span style={{fontSize:'12px',color:C.danger,fontWeight:'700',padding:'2px 8px',borderRadius:'6px',backgroundColor:C.dangerLight}}>{'⚠️ Недоплата: '+formatRub(owe)}</span>}
                          </div>
                        </div>
                        <div style={{display:'flex',gap:'4px',alignItems:'center',flexWrap:'wrap'}}>
                          <span style={invoiceBadge(invoice)}>{invoice.status}</span>
                          {canPay&&invoice.status==='На утверждении'&&<InvoiceApproval
                            key={JSON.stringify([companyContext?.selectedCompanyId, user.id, invoice.companyId, invoice.id, invoice.supplierId, invoice.supplierName, invoice.invoiceNumber, total])}
                            invoice={invoice} total={total} approve={approveInvoice} btnGr={btnGr} btnG={btnG} />}
                          {process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED !== 'true' && canPay&&(invoice.status==='Утверждён'||invoice.status==='Частично оплачен')&&owe>0&&<RecordPaymentButton onRecord={setStep=>payInvoice(invoice, total, paidAmount, owe, setStep)} style={{...btnO,padding:'4px 8px',fontSize:'11px'}}>💰 Зафиксировать оплату</RecordPaymentButton>}
                          {canPay && <SupplierPaymentButton document={invoice} documentKind="invoice" companyContext={companyContext} user={user} onSuccess={loadAll} style={btnO} />}
                          {canPay&&<button  title="Удалить счёт" aria-label="Удалить счёт" onClick={()=>deleteInvoice(invoice)} style={{...btnR,padding:'4px 8px'}}><Trash2 size={11}/></button>}
                        </div>
                      </div>
                      <InvoiceDeliveryProgress C={C} invoice={invoice} invoices={supplierInvoices}
                        companyId={companyContext?.selectedCompanyId} requests={supplyRequests}
                        offers={supplierOffers} deliveries={supplyDeliveries} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default SupplySupplierInvoicesPanel;
