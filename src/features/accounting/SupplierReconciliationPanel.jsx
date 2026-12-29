import React from 'react';
import {statementToday} from '../../utils/print/signedStatements';
import {paymentLabel} from '../../utils/paymentMoney';
import {buildSupplierReconciliationDraft,newSupplierReconciliationRow,readSupplierPaymentHistory,
  supplierBalanceText,supplierReconciliationDraft,supplierReconciliationParties} from '../../utils/print/supplierReconciliation';

const field={display:'block',width:'100%',minWidth:0,boxSizing:'border-box',padding:8,marginTop:4};
const grid={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(150px,100%),1fr))',gap:10};

function Draft({API,companyId,card,button,showPreview}) {
  const [parties,setParties]=React.useState(null),[selected,setSelected]=React.useState('');
  const [history,setHistory]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const errorId=React.useId();
  const errorRef=React.useRef(null);
  React.useEffect(()=>{
    const alert=errorRef.current;
    if(!error || !alert?.closest('details')?.open) return;
    // Keep a late response from pulling the user back after they have scrolled away.
    const button=alert.previousElementSibling?.getBoundingClientRect();
    if(button && button.bottom>0 && button.top<window.innerHeight) {
      alert.scrollIntoView?.({block:'nearest'});
    }
  },[error]);
  const errorMessage=error&&<p id={errorId} ref={errorRef} role="alert" style={{
    margin:'8px 0',padding:10,borderLeft:'4px solid var(--c-danger)',borderRadius:6,
    backgroundColor:'var(--c-danger-light)',color:'var(--c-text)',lineHeight:1.45,
  }}>{error}</p>;
  const today=statementToday();
  const [from,setFrom]=React.useState(today.slice(0,7)+'-01'),[to,setTo]=React.useState(today);
  const [opening,setOpening]=React.useState(''),[manual,setManual]=React.useState([]),[reviewed,setReviewed]=React.useState(false);
  const pending=React.useRef(null);
  React.useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
  const supplier=parties?.suppliers.find(item=>String(item.id)===selected);
  const input={company:parties?.company,supplier,history,from,to,opening,manual};
  const report=supplierReconciliationDraft(input);
  const clearStatement=()=>{setHistory(null);setOpening('');setManual([]);setReviewed(false);};
  const run=async work=>{
    if(pending.current) return;
    const controller=new AbortController();pending.current=controller;
    setBusy(true);setError('');
    const read=async path=>{
      const response=await fetch(API+path,{headers:{'X-Company-Mode':'company','X-Company-Id':String(companyId)},
        signal:controller.signal,cache:'no-store'});
      if(!response.ok) {
        if(response.status===404 && path.includes('/supplier-payments?')) throw new Error('ledger unavailable');
        throw new Error('Не удалось загрузить источник.');
      }
      const result=await response.json();
      if(controller.signal.aborted) throw new Error('abort');
      return result;
    };
    try { await work(read,controller.signal); }
    catch(error) {
      if(!controller.signal.aborted) setError(error.message==='ledger unavailable'
        ? 'Журнал подтверждённых оплат недоступен (404). Предпросмотр недоступен. Повторите загрузку или обратитесь к администратору. Отсутствие журнала не означает нулевой долг.'
        : 'Не удалось полностью проверить источник. Предпросмотр недоступен; повторите загрузку.');
    }
    finally {if(pending.current===controller){pending.current=null;setBusy(false);}}
  };
  const loadParties=()=>run(async(read,signal)=>{
    setParties(null);setSelected('');clearStatement();
    const [company,items]=await Promise.all([read('/company-requisites'),read('/suppliers')]);
    if(!signal.aborted) setParties(supplierReconciliationParties(companyId,company,items));
  });
  const loadHistory=()=>run(async(read,signal)=>{
    setHistory(null);setReviewed(false);
    const result=await readSupplierPaymentHistory(read,companyId,supplier.id);
    if(!signal.aborted) setHistory(result);
  });
  const changeSupplier=value=>{setSelected(value);clearStatement();setError('');};
  const control=(setter,value)=>{setter(value);setReviewed(false);};
  const changeManual=(index,key,value)=>control(setManual,manual.map((row,i)=>i===index?{...row,[key]:value}:row));
  return <details style={{...card,marginBottom:12,padding:12,overflowWrap:'anywhere'}}>
    <summary style={{cursor:'pointer',fontWeight:600}}>Акт сверки с поставщиком</summary>
    <p>Печатный черновик по одной карточке поставщика и выбранной компании. Из журнала берутся только подтверждённые денежные операции. Счёт не равен принятой поставке.</p>
    <button type="button" style={button} disabled={busy} aria-describedby={error&&!supplier?errorId:undefined}
      onClick={loadParties}>{busy&&!supplier?'Загружаем…':parties?'Обновить список (сбросит черновик)':'Загрузить поставщиков и реквизиты'}</button>
    {!supplier&&errorMessage}
    {parties&&<div style={{marginTop:8}}>
      <p>Покупатель: {parties.company.name||'не указано'} · ИНН {parties.company.inn||'не указан'}</p>
      <label>Поставщик<select aria-label="Поставщик для сверки" style={field} disabled={busy} value={selected} onChange={e=>changeSupplier(e.target.value)}>
        <option value="">Выберите карточку</option>
        {parties.suppliers.map(item=><option key={item.id} value={item.id}>{item.name||'Без названия'} · ИНН {item.inn||'нет'} · № {item.id}</option>)}
      </select></label>
      {parties.suppliers.length===0&&<p>Нет карточек поставщиков выбранной компании.</p>}
    </div>}
    {supplier&&<>
      {supplier.related>0&&<p role="alert">У этой карточки есть связанные карточки. Их историю не объединяем автоматически; сверяйте по оригиналам отдельно.</p>}
      <button type="button" style={{...button,marginTop:8}} disabled={busy}
        aria-describedby={error?errorId:undefined} onClick={loadHistory}>
        {busy?'Загружаем журнал оплат…':history?'Обновить журнал оплат поставщика':'Загрузить журнал оплат поставщика'}
      </button>
      {errorMessage}
    </>}
    {history&&<>
      <div style={{...grid,marginTop:12}}>
        <label>С<input type="date" aria-label="Начало периода сверки" style={field} value={from} onChange={e=>control(setFrom,e.target.value)}/></label>
        <label>По<input type="date" aria-label="Конец периода сверки" style={field} value={to} onChange={e=>control(setTo,e.target.value)}/></label>
        <label>Начальное сальдо, ₽<input style={field} inputMode="decimal" value={opening} onChange={e=>control(setOpening,e.target.value)}/></label>
      </div>
      <p>Введите 0, если сальдо нет. Положительное — долг покупателя, отрицательное — долг поставщика.</p>
      <h4>Операции по первичным документам</h4>
      <p>Добавьте принятые поставки/работы, корректировки и деньги вне загруженного журнала. Не повторяйте оплаты из журнала и не считайте счёт принятым товаром.</p>
      {manual.map((row,i)=><fieldset key={i} style={{padding:8,minWidth:0,border:'1px solid #94a3b8',margin:'0 0 8px',borderRadius:6}}>
        <legend>Операция {i+1}</legend>
        <div style={grid}>
          <label>Дата<input type="date" aria-label={'Дата операции '+(i+1)} style={field} value={row.date} onChange={e=>changeManual(i,'date',e.target.value)}/></label>
          <label>Первичный документ<input aria-label={'Основание операции '+(i+1)} style={field} maxLength={300} value={row.description} onChange={e=>changeManual(i,'description',e.target.value)}/></label>
          <label>Вид<select aria-label={'Вид операции '+(i+1)} style={field} value={row.kind} onChange={e=>changeManual(i,'kind',e.target.value)}>
            <option value="">Выберите</option><option value="credit">Увеличение долга покупателя</option><option value="debit">Уменьшение долга покупателя</option>
          </select></label>
          <label>Сумма, ₽<input aria-label={'Сумма операции '+(i+1)} style={field} inputMode="decimal" value={row.amount} onChange={e=>changeManual(i,'amount',e.target.value)}/></label>
        </div>
        <button type="button" style={button} onClick={()=>control(setManual,manual.filter((_,index)=>index!==i))}>Удалить операцию {i+1}</button>
      </fieldset>)}
      <button type="button" style={button} disabled={manual.length>=100} onClick={()=>control(setManual,[...manual,newSupplierReconciliationRow()])}>Добавить операцию по первичке</button>
      {report?<div style={{marginTop:8}}>
        {report.nonCash.length>0&&<div role="alert">
          <p>Неденежные корректировки не включены в денежный оборот. Сверьте их по первичке:</p>
          <ul>{report.nonCash.map(item=><li key={item.operationId}>{item.date} · {item.description} · операция № {item.operationId} · {paymentLabel(item.amount)} ₽</li>)}</ul>
        </div>}
        <h4>Операции за период</h4>
        {!report.rows.length&&<p>Нет операций по указанным основаниям.</p>}
        {report.rows.map(row=><div key={row.key} style={{display:'flex',flexWrap:'wrap',gap:8,justifyContent:'space-between',padding:'8px 0',borderBottom:'1px solid #94a3b8'}}>
          <span>{row.date} · {row.description}{row.manual?' · по первичке':''}</span>
          <b>{row.debit?'Дебет '+paymentLabel(row.debit):'Кредит '+paymentLabel(row.credit)} ₽</b>
        </div>)}
        <p>Обороты: дебет {paymentLabel(report.debit)} ₽ · кредит {paymentLabel(report.credit)} ₽</p>
        <p>Конечное сальдо по указанным операциям: <b>{supplierBalanceText(report.closing)}</b></p>
        <label style={{display:'flex',gap:8,alignItems:'start',margin:'12px 0'}}>
          <input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>
          Сверил первичные документы, начальные остатки, связанные карточки, актуальность оплат и неденежные операции. Ничего не учтено повторно.
        </label>
      </div>:<p>Проверьте реквизиты (наименование, ИНН обеих сторон), даты, начальное сальдо и заполнение всех операций.</p>}
      <button type="button" style={button} disabled={busy||!report||!reviewed} onClick={()=>showPreview(buildSupplierReconciliationDraft(input),'Акт сверки с поставщиком · черновик')}>Предпросмотр акта сверки с поставщиком</button>
    </>}
  </details>;
}

export default function SupplierReconciliationPanel({companyContext,user,role,...props}) {
  const companyId=Number(companyContext?.selectedCompanyId);
  if(companyContext?.mode!=='company'||!Number.isSafeInteger(companyId)||companyId<=0||
    !['директор','бухгалтер'].includes(role)||typeof props.showPreview!=='function') return null;
  return <Draft key={companyId+':'+user?.id+':'+role} {...props} companyId={companyId}/>;
}
