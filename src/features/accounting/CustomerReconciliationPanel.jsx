import React from 'react';
import {API} from '../../api';
import {statementToday} from '../../utils/print/signedStatements';
import {paymentLabel} from '../../utils/paymentMoney';
import {balanceText,buildReconciliationDraft,newReconciliationRow,reconciliationContracts,reconcileDraft} from '../../utils/print/customerReconciliation';

const input={display:'block',width:'100%',minWidth:0,boxSizing:'border-box',padding:8,marginTop:4};
const grid={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(150px,100%),1fr))',gap:10};

export default function CustomerReconciliationPanel({companyId,project,card,button,showPreview}) {
  const [data,setData]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(false);
  const [contract,setContract]=React.useState('');
  const today=statementToday();
  const [from,setFrom]=React.useState(today.slice(0,7)+'-01'),[to,setTo]=React.useState(today);
  const [opening,setOpening]=React.useState(''),[manual,setManual]=React.useState([]),[reviewed,setReviewed]=React.useState(false);
  const pending=React.useRef(null);
  React.useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
  const group=data?.contracts.find(item=>item.key===contract);
  const report=reconcileDraft(group,from,to,opening,manual);
  async function load() {
    if(pending.current) return;
    const controller=new AbortController();
    pending.current=controller;setBusy(true);setError(false);setData(null);setContract('');
    setOpening('');setManual([]);setReviewed(false);
    const read=async path=>{
      const response=await fetch(API+path,{
        headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)},
        cache:'no-store',signal:controller.signal,
      });
      if(!response.ok) throw new Error('read');
      return response.json();
    };
    try {
      const [docs,pays]=await Promise.all([read('/project-documents'),read('/project-payments')]);
      if(!controller.signal.aborted) setData(reconciliationContracts(companyId,project,docs,pays));
    } catch {if(!controller.signal.aborted) setError(true);}
    finally {if(pending.current===controller){pending.current=null;setBusy(false);}}
  }
  const control=(setter,value)=>{setter(value);setReviewed(false);};
  const resetContract=value=>{setContract(value);setOpening('');setManual([]);setReviewed(false);};
  const changeManual=(index,key,value)=>control(setManual,manual.map((row,i)=>i===index?{...row,[key]:value}:row));
  if(Number(project.companyId??project.company_id)!==Number(companyId)) return null;
  return <details style={{...card,marginBottom:8,padding:12,overflowWrap:'anywhere'}}>
    <summary style={{cursor:'pointer',fontWeight:600}}>Акт сверки с заказчиком</summary>
    <p>Подтверждённые КС-3 и связанные поступления по одному договору. КС-2 повторно не учитываются. Начальное сальдо и остальные операции вводятся по первичным документам.</p>
    <button type="button" style={button} disabled={busy} onClick={load}>{busy?'Загружаем…':'Загрузить основания сверки'}</button>
    {error&&<p role="alert">Не удалось проверить документы или связанные поступления. Проверьте доступ и повторите загрузку.</p>}
    {data&&<>
      {data.unverified>0&&<p role="alert">Неподтверждённых комплектов КС-3: {data.unverified}. В автоматическую выборку не включены, необходимо сверить отдельно.</p>}
      {data.pendingCredits&&<p role="alert">Есть зачёты авансов. Они не добавляются автоматически: проверьте дату платежа и остатки, не учитывайте одно поступление повторно.</p>}
      {data.contracts.length===0?<p>Нет подтверждённых КС-3 с проверенными реквизитами по этому объекту.</p>:
        <label>Договор для сверки<select aria-label="Договор для сверки" style={input} value={contract} onChange={event=>resetContract(event.target.value)}>
          <option value="">Выберите договор</option>
          {data.contracts.map(item=><option key={item.key} value={item.key}>{item.contract.number} · {item.customer.fullName} · № {item.key}</option>)}
        </select></label>}
    </>}
    {group&&<>
      <div style={{...grid,marginTop:12}}>
        <label>С<input aria-label="Начало периода сверки" style={input} type="date" value={from} onChange={e=>control(setFrom,e.target.value)}/></label>
        <label>По<input aria-label="Конец периода сверки" style={input} type="date" value={to} onChange={e=>control(setTo,e.target.value)}/></label>
        <label>Начальное сальдо, ₽<input style={input} inputMode="decimal" value={opening}
          onChange={e=>control(setOpening,e.target.value)}/></label>
      </div>
      <p>Введите 0, если сальдо на начало периода нет. Положительное — долг заказчика, отрицательное — долг исполнителя.</p>
      <h4>Дополнительные подтверждённые операции</h4>
      {manual.map((row,i)=><fieldset key={i} style={{padding:8,minWidth:0,border:'1px solid #94a3b8',margin:'0 0 8px',borderRadius:6}}>
        <legend>Дополнение {i+1}</legend>
        <div style={grid}>
          <label>Дата<input aria-label={'Дата дополнения '+(i+1)} style={input} type="date" value={row.date} onChange={e=>changeManual(i,'date',e.target.value)}/></label>
          <label>Основание<input aria-label={'Основание дополнения '+(i+1)} style={input} maxLength={300} value={row.description} onChange={e=>changeManual(i,'description',e.target.value)}/></label>
          <label>Операция<select aria-label={'Операция дополнения '+(i+1)} style={input} value={row.kind} onChange={e=>changeManual(i,'kind',e.target.value)}>
            <option value="">Выберите</option><option value="debit">Увеличение долга заказчика</option><option value="credit">Уменьшение долга заказчика</option>
          </select></label>
          <label>Сумма, ₽<input aria-label={'Сумма дополнения '+(i+1)} style={input} inputMode="decimal" value={row.amount} onChange={e=>changeManual(i,'amount',e.target.value)}/></label>
        </div>
        <button type="button" style={button} onClick={()=>control(setManual,manual.filter((_,index)=>index!==i))}>Удалить дополнение {i+1}</button>
      </fieldset>)}
      <button type="button" style={button} disabled={manual.length>=100} onClick={()=>control(setManual,[...manual,newReconciliationRow()])}>Добавить операцию сверки</button>
      {report&&<>
        <h4>Операции за период</h4>
        {!report.rows.length&&<p>По указанным основаниям операций за период нет.</p>}
        {report.rows.map(row=><div key={row.key} style={{display:'flex',flexWrap:'wrap',gap:8,justifyContent:'space-between',padding:'8px 0',borderBottom:'1px solid #94a3b8'}}>
          <span>{row.date} · {row.description}</span>
          <b>{row.debit?'Дебет '+paymentLabel(row.debit):'Кредит '+paymentLabel(row.credit)} ₽</b>
        </div>)}
        <p>Конечное сальдо по указанным операциям: <b>{balanceText(report.closing)}</b></p>
        <label style={{display:'flex',gap:8,alignItems:'start',margin:'12px 0'}}>
          <input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>
          Сверил начальное сальдо, все операции и незачисленные авансы с первичными документами. Повторных поступлений нет.
        </label>
      </>}
      <button type="button" style={button} disabled={!report||!reviewed}
        onClick={()=>showPreview(buildReconciliationDraft(group,from,to,opening,manual),'Акт сверки · черновик')}>Предпросмотр акта сверки</button>
    </>}
  </details>;
}
