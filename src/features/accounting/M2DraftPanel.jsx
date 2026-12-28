import React from 'react';
import { quantityWords } from '../../utils/print/quantityWords';
import { journalRowMatchesProject } from '../work-journal/journalProjectMatch';

const positiveId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const company = row => positiveId(row?.companyId ?? row?.company_id);
const text = value => String(value ?? '').trim();
const emptyRow = () => ({name:'', unit:'', quantity:'', qtyText:''});

function activeParties(rows, owner) {
  return (rows || []).filter(row => owner && company(row) === owner &&
    positiveId(row.id) && text(row.name) && row.active !== false && !row.archived &&
    !['Уволен','Отключён'].includes(row.status));
}

const sourceRows = (kind, doc) => kind === 'Счёт поставщика' ? doc.warehouseInvoiceItems : doc.items;

function sourceDocuments(project, projects, supplierId, invoiceGroups) {
  const owner = company(project);
  if (!owner || !positiveId(supplierId)) return [];
  return invoiceGroups.flatMap(([kind, docs]) => (docs || [])
    .filter(doc => company(doc) === owner && positiveId(doc.id) &&
      positiveId(doc.supplierId ?? doc.supplier_id) === positiveId(supplierId) &&
      doc.accountingRequired !== false && !['Аннулирован','Аннулирована','Отменён','Отменена'].includes(doc.status) &&
      doc.location !== 'Основной склад' &&
      journalRowMatchesProject({...doc, project:doc.projectName ?? doc.project_name ?? doc.project ?? doc.location}, project, projects) &&
      Array.isArray(sourceRows(kind, doc)) && sourceRows(kind, doc).length > 0)
    .map(doc => ({
      id:kind + ':' + doc.id,
      label:kind + ' № ' + (doc.invoiceNumber || doc.number || doc.id) + ' · ' + (doc.invoiceDate || doc.date || 'без даты'),
      items:sourceRows(kind, doc),
    })));
}

function copyRows(items) {
  return items.map(item => ({
    name:text(item?.name ?? item?.materialName), unit:text(item?.unit),
    quantity:text(item?.quantity), qtyText:'',
  }));
}

function validQuantity(value) {
  const normalized = text(value).replace(',', '.');
  return /^\d+(?:\.\d+)?$/.test(normalized) && Number.isFinite(Number(normalized)) && Number(normalized)>0;
}

const fieldStyle={display:'block',width:'100%',minWidth:0,boxSizing:'border-box',padding:'8px',marginTop:4};
const gridStyle={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(150px,100%),1fr))',gap:10};

export default function M2DraftPanel({project, projects, suppliers, staff, supplierInvoices, invoices,
  onPreview, onClose, card, C, button, busy=false}) {
  const owner=company(project);
  const partners=activeParties(suppliers,owner);
  const employees=activeParties(staff,owner);
  const [partnerId,setPartnerId]=React.useState('');
  const [employeeId,setEmployeeId]=React.useState('');
  const [passport,setPassport]=React.useState('');
  const [sourceId,setSourceId]=React.useState('');
  const [rows,setRows]=React.useState([emptyRow()]);
  const supplier=partners.find(row=>String(row.id)===partnerId);
  const employee=employees.find(row=>String(row.id)===employeeId);
  const sources=sourceDocuments(project,projects,partnerId,[['Счёт поставщика',supplierInvoices],['Накладная склада',invoices]]);
  const source=sources.find(row=>row.id===sourceId);
  const invalidSource=Boolean(sourceId && !source);
  const valid=Boolean(supplier && employee && passport.trim() && !invalidSource && rows.length &&
    rows.every(row=>text(row.name) && text(row.unit) && validQuantity(row.quantity) && (text(row.qtyText) || quantityWords(row.quantity))));
  const updateRow=(index,key,value)=>setRows(previous=>previous.map((row,i)=>i===index?{...row,[key]:value}:row));
  const selectSource=value=>{
    setSourceId(value);
    const selected=sources.find(row=>row.id===value);
    setRows(selected?copyRows(selected.items):[emptyRow()]);
  };
  const submit=()=>{
    if(!valid || busy) return;
    onPreview(supplier,rows.map(row=>({name:text(row.name),unit:text(row.unit),
      quantity:text(row.quantity).replace(',','.'),qtyText:text(row.qtyText)||quantityWords(row.quantity)})),project.name,employee.name,passport.trim());
  };

  return <section aria-label="Черновик доверенности М-2" style={{...card,marginTop:12,padding:12,border:'1px solid '+(C.border||'#ddd'),borderRadius:8}}>
    <h3 style={{fontSize:15,margin:'0 0 12px'}}>Доверенность М-2</h3>
    <fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
    <div style={gridStyle}>
      <label>Поставщик<select aria-label="Поставщик М-2" style={fieldStyle} value={partnerId}
        onChange={event=>{setPartnerId(event.target.value);setSourceId('');setRows([emptyRow()]);}}>
        <option value="">Выберите поставщика</option>
        {partners.map(row=><option key={row.id} value={String(row.id)}>{[row.name,row.inn,'№'+row.id].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      <label>Сотрудник<select aria-label="Сотрудник М-2" style={fieldStyle} value={employeeId} onChange={event=>setEmployeeId(event.target.value)}>
        <option value="">Выберите сотрудника</option>
        {employees.map(row=><option key={row.id} value={String(row.id)}>{[row.name,row.role,'№'+row.id].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      <label>Серия и номер паспорта<input aria-label="Паспорт получателя М-2" autoComplete="off" style={fieldStyle} value={passport} onChange={event=>setPassport(event.target.value)}/></label>
    </div>
    {!partners.length || !employees.length ? <p role="alert">Добавьте активного поставщика и сотрудника выбранной компании.</p> : null}
    <label style={{display:'block',marginTop:12}}>Материалы из документа
      <select aria-label="Источник материалов М-2" style={fieldStyle} value={sourceId} disabled={!supplier} onChange={event=>selectSource(event.target.value)}>
        <option value="">Заполнить вручную</option>
        {sources.map(item=><option value={item.id} key={item.id}>{item.label}</option>)}
      </select>
    </label>
    <p style={{fontSize:12,color:C.textSec,margin:'6px 0 10px'}}>Копирование строк — только черновик. Проверьте количество к получению; склад и оплаты не изменяются.</p>
    {invalidSource && <p role="alert">Источник больше недоступен. Выберите другой или ручной ввод.</p>}
    {rows.map((row,i)=><fieldset key={i} style={{padding:8,minWidth:0,border:'1px solid '+(C.border||'#ddd'),margin:'0 0 8px',borderRadius:6}}>
      <legend>Материал {i+1}</legend>
      <div style={gridStyle}>
        {[['name','Наименование'],['unit','Ед. изм.'],['quantity','Количество'],['qtyText','Количество прописью']].map(([key,label])=>
          <label key={key}>{label}<input style={fieldStyle} aria-label={label+' '+(i+1)} inputMode={key==='quantity'?'decimal':undefined}
            placeholder={key==='qtyText'?quantityWords(row.quantity):undefined} value={row[key]} onChange={event=>updateRow(i,key,event.target.value)}/></label>)}
      </div>
      <button style={{...button,marginTop:8}} type="button" onClick={()=>setRows(prev=>prev.filter((_,index)=>index!==i))}>Удалить материал {i+1}</button>
    </fieldset>)}
    <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
      <button type="button" style={button} onClick={()=>setRows(prev=>[...prev,emptyRow()])}>Добавить материал</button>
      <button type="button" style={button} disabled={!valid || busy} onClick={submit}>{busy?'Проверяем реквизиты…':'Предпросмотр М-2'}</button>
    </div>
    <p style={{fontSize:12}}>Количество прописью заполняется автоматически для обычных чисел. Проверьте текст или введите свой вариант.</p>
    </fieldset>
    <button type="button" style={button} onClick={onClose}>Отмена М-2</button>
  </section>;
}
