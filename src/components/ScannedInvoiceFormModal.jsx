import RussianPeriodField, { isDocumentDate } from './common/RussianPeriodField';
import SubmitButton from './common/SubmitButton';
import React from 'react';
import { Check, Plus, X } from 'lucide-react';
import { API } from '../api';
import { createWarehouseInvoiceItemForm } from '../features/warehouse/warehouseInitialForms';
import { formatRub } from '../utils/formatMoney';
import { invoiceUnitSelectValue } from '../utils/measureUtils';

export function receiptBlockers(invoice = {}, { fileRequired = false, hasOriginal = false, dateInputValid = true } = {}) {
  const missing = [];
  if (invoice.physicalReceiptConfirmed !== true) missing.push('Подтвердите фактическое прибытие и количество');
  if (fileRequired && !hasOriginal) missing.push('Загрузите оригинал документа');
  if (!String(invoice.number || '').trim()) missing.push('Укажите номер документа');
  if (!dateInputValid || !isDocumentDate(invoice.date)) missing.push('Укажите корректную дату документа');
  if (!invoice.location) missing.push('Выберите склад');
  if (!(invoice.items || []).some(item => item.name && Number(item.quantity) > 0)) missing.push('Добавьте хотя бы одну позицию');
  return missing;
}

export default function ScannedInvoiceFormModal({
  user,
  companyId,
  showScannedInvoiceForm,
  setShowScannedInvoiceForm,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnR,
  newInvoice,
  setNewInvoice,
  projects,
  getProjectWorkPackageOptions,
  getProjectEstimateWorkOptions,
  units,
  saveInvoiceNew,
}) {
  const [rememberingTemplate, setRememberingTemplate] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [dateInputValid, setDateInputValid] = React.useState(true);
  const templateRequest = React.useRef(0);
  const templateBusy = React.useRef(false);
  const latestDraft = React.useRef(newInvoice);
  latestDraft.current = newInvoice;
  const effectiveCompanyId = companyId ?? user?.companyId ?? user?.company_id;
  const scope = `${user?.id ?? ''}:${effectiveCompanyId ?? ''}:${newInvoice.receiptDraftId || ''}:${newInvoice.location || ''}:${showScannedInvoiceForm}`;
  const latestScope = React.useRef(scope);
  latestScope.current = scope;
  React.useEffect(() => {
    const requestToken = templateRequest;
    const busyToken = templateBusy;
    requestToken.current++; busyToken.current=false; setRememberingTemplate(false);
    return () => {requestToken.current++; busyToken.current=false;};
  }, [scope]);
  if (!showScannedInvoiceForm) return null;
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;
  const invoiceProject = newInvoice.location && newInvoice.location !== 'Основной склад' ? newInvoice.location : '';
  const packageOptions = invoiceProject && typeof getProjectWorkPackageOptions === 'function'
    ? getProjectWorkPackageOptions(invoiceProject)
    : [];
  const defaultWorkPackage = packageOptions.length === 1 ? packageOptions[0] : '';
  const scanRecognition = newInvoice.scanRecognition || {};
  const isMainWarehouse = newInvoice.location === 'Основной склад';
  const canReceiveWithoutSupplier = ['директор', 'зам_директора'].includes(String(user?.role || ''));
  const inventoryOnly = isMainWarehouse && newInvoice.inventoryOnly === true;
  const manualEntry = newInvoice.manualEntry === true || newInvoice.manualQuantityConfirmed === true || inventoryOnly;
  const realScan = String(newInvoice.sourceType || '').startsWith('scan_') || Boolean(scanRecognition.method);
  const isScannedInvoice = realScan;
  const hasOriginal = (newInvoice.originalUrls || newInvoice.photos || []).length > 0;
  const fileRequired = realScan && !manualEntry;

  const updateItem = (idx, patch) => {
    const items=[...newInvoice.items];
    items[idx]={...items[idx],...patch};
    if ('quantity' in patch || 'price' in patch) {
      const total=Number(items[idx].quantity)*Number(items[idx].price);
      items[idx].lineTotal=Number.isFinite(total) ? String(Math.round(total*100)/100) : '';
    }
    setNewInvoice({...newInvoice,items,...(isScannedInvoice?{scanHasManualCorrections:true}:{})});
  };
  const workOptionsForItem = (item = {}) => invoiceProject && typeof getProjectEstimateWorkOptions === 'function'
    ? getProjectEstimateWorkOptions(invoiceProject, item.workPackage || newInvoice.workPackage || '')
    : [];
  const updateItemWork = (idx, value) => {
    const item = (newInvoice.items || [])[idx] || {};
    const option = workOptionsForItem(item).find(row => row.value === value);
    if (!option) {
      updateItem(idx, {estimateWorkValue:'', estimateId:'', estimateItemKey:'', parentWorkKey:'', parentWorkName:'', parentWorkSourceCode:'', sectionName:''});
      return;
    }
    updateItem(idx, {
      estimateWorkValue:option.value,
      estimateId:option.estimateId,
      estimateItemKey:option.estimateItemKey,
      parentWorkKey:option.parentWorkKey,
      parentWorkName:option.parentWorkName,
      parentWorkSourceCode:option.parentWorkSourceCode,
      sectionName:option.sectionName,
      workPackage:option.workPackage || item.workPackage || '',
    });
  };
  const updateLocation = (location) => {
    const project = location !== 'Основной склад' ? location : '';
    const packages = project && typeof getProjectWorkPackageOptions === 'function'
      ? getProjectWorkPackageOptions(project)
      : [];
    const defaultPackage = packages.length === 1 ? packages[0] : '';
    setNewInvoice({
      ...newInvoice,
      location,
      project,
      warehouseTarget: project ? 'object' : 'main',
      inventoryOnly: project ? false : newInvoice.inventoryOnly,
      accountingRequired: project ? true : newInvoice.accountingRequired,
      syncSupplierInvoice: project ? true : newInvoice.syncSupplierInvoice,
      selectedAction: project
        ? 'receive_to_warehouse'
        : (newInvoice.inventoryOnly ? 'receive_stock_without_supplier' : 'receive_to_warehouse'),
      sourceType: project
        ? (isScannedInvoice ? newInvoice.sourceType : 'manual_project_invoice')
        : (newInvoice.inventoryOnly ? 'manual_main_receipt' : (isScannedInvoice ? newInvoice.sourceType : 'manual_main_invoice')),
      workPackage: defaultPackage,
      items: (newInvoice.items || []).map(item => ({...item, workPackage: item.workPackage || defaultPackage})),
      ...(isScannedInvoice ? {scanHasManualCorrections:true} : {}),
    });
  };

  const save = async () => {
    if (String(newInvoice.vat).includes('уточните')) return alert('Проверьте ставку НДС по оригиналу');
    const missing = receiptBlockers(newInvoice, { fileRequired, hasOriginal, dateInputValid });
    if (missing.length) {
      setFormError(missing.join('. '));
      return;
    }
    const validItems=(newInvoice.items||[]).filter(i=>i.name&&Number(i.quantity)>0);
    if (isScannedInvoice && itemsTotal > 0 && !(Number(newInvoice.totalWithVat) > 0)) {
      setFormError('Итог по оригиналу не может быть нулём, если у строк есть сумма. Проверьте цены.');
      setNewInvoice(prev => ({...prev, totalWithVat: Math.round(itemsTotal * 100) / 100}));
      return;
    }
    if (isScannedInvoice && Number(newInvoice.totalWithVat) > 0 && Math.abs(itemsTotal-Number(newInvoice.totalWithVat)) > Math.max(.02,validItems.length*.01)) {
      setFormError('Сумма строк не соответствует итогу оригинала. Проверьте суммы перед сохранением.');
      return;
    }
    setFormError('');
    try{
      const saved = await saveInvoiceNew();
      if (saved) setShowScannedInvoiceForm(false);
      else setFormError('Приход не сохранён. Исправьте причину рядом с кнопкой и повторите.');
    }catch(e){alert('Ошибка: '+(e.message||e));}
  };

  const patchInvoice = (patch, markEdited = true) => {
    setNewInvoice({
      ...newInvoice,
      ...patch,
      ...(markEdited && isScannedInvoice ? {scanHasManualCorrections:true} : {}),
    });
  };

  const setInventoryOnly = (enabled) => {
    patchInvoice({
      inventoryOnly: enabled,
      accountingRequired: !enabled,
      syncSupplierInvoice: !enabled,
      selectedAction: enabled ? 'receive_stock_without_supplier' : 'receive_to_warehouse',
      sourceType: enabled ? 'manual_main_receipt' : 'manual_main_invoice',
      supplierId: enabled ? '' : newInvoice.supplierId,
      supplier: enabled ? '' : newInvoice.supplier,
      supplierName: enabled ? '' : newInvoice.supplierName,
      isNewSupplier: enabled ? false : newInvoice.isNewSupplier,
      newSupplierName: enabled ? '' : newInvoice.newSupplierName,
      vat: enabled ? 'Без НДС' : newInvoice.vat,
    });
  };

  const rememberInvoiceTemplate = async () => {
    if (templateBusy.current || (newInvoice.date && !dateInputValid)) return;
    const supplierName = String(newInvoice.supplier || newInvoice.newSupplierName || scanRecognition.supplierName || '').trim();
    if (!supplierName) return alert('Сначала укажите поставщика.');
    const items = (newInvoice.items || []).filter(item => item.name && Number(item.quantity) > 0);
    if (!items.length) return alert('Добавьте хотя бы одну распознанную позицию.');
    templateBusy.current = true;
    const request = ++templateRequest.current;
    const snapshot = newInvoice;
    const current = () => request === templateRequest.current && scope === latestScope.current;
    const unchanged = () => current() && latestDraft.current === snapshot;
    setRememberingTemplate(true);
    try {
      const response = await fetch(API + '/supplier-invoice-templates/learn', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          companyId:effectiveCompanyId,
          supplierId:newInvoice.supplierId || scanRecognition.supplierId || 0,
          supplierName,
          number:newInvoice.number || '',
          date:newInvoice.date || '',
          documentType:newInvoice.scanDocumentType || 'supplier_invoice',
          vat:newInvoice.vat || '',
          totalBase:newInvoice.totalBase || 0,
          totalVat:newInvoice.totalVat || 0,
          totalWithVat:newInvoice.totalWithVat || 0,
          items,
          recognition:scanRecognition,
          project:newInvoice.project || '',
        })
      });
      const data = await response.json().catch(()=>({}));
      if (!response.ok || !data.ok) throw new Error(data.detail || data.error || 'Не удалось сохранить правило поставщика');
      if (!unchanged()) return;
      setNewInvoice(prev => prev === snapshot ? {
        ...prev, scanRecognition:data.recognition || scanRecognition, scanHasManualCorrections:false,
      } : prev);
      alert('Правило распознавания поставщика сохранено.');
    } catch (error) {
      if (unchanged()) alert(error.message || 'Не удалось сохранить правило поставщика');
    } finally {
      if (current()) {templateBusy.current=false; setRememberingTemplate(false);}
    }
  };

  const inputStyle = {
    ...inp,
    width:'100%',
    minWidth:0,
    boxSizing:'border-box',
  };
  const itemInputStyle = {
    ...inputStyle,
    marginBottom:0,
    fontSize:isMobile ? '15px' : '12px',
    padding:isMobile ? '10px 12px' : undefined,
  };
  const itemSelectStyle = {
    ...itemInputStyle,
    fontSize:isMobile ? '15px' : '11px',
    padding:isMobile ? '10px 12px' : '6px 4px',
  };
  const itemsTotal = (newInvoice.items||[]).reduce((s,i)=>s+(Number(i.lineTotal||0)||Number(i.quantity||0)*Number(i.price||0)),0);
  const displayTotal = Number(newInvoice.totalWithVat||0) || itemsTotal;
  const displayVat = Number(newInvoice.totalVat||0);
  const scanWarnings = Array.isArray(newInvoice.scanWarnings) ? newInvoice.scanWarnings.filter(Boolean) : [];
  const isDraftNumber = /^SCAN-\d{8}-\d{4}$/i.test(String(newInvoice.number || ''));
  const supplierName = String(newInvoice.supplier || newInvoice.newSupplierName || '').trim();
  const noSupplierReceipt = !supplierName && !hasOriginal && (manualEntry || !realScan);
  const saveBlockers = receiptBlockers(newInvoice, { fileRequired, hasOriginal, dateInputValid });
  const canRememberTemplate = !inventoryOnly && isScannedInvoice && String(newInvoice.supplier || newInvoice.newSupplierName || scanRecognition.supplierName || '').trim();

  return (
    <div style={{position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:500,display:'flex',alignItems:'center',justifyContent:'center',boxSizing:'border-box',paddingTop:isMobile?'max(12px, var(--safe-top))':'var(--safe-top)',paddingRight:isMobile?'max(12px, var(--safe-right))':'var(--safe-right)',paddingBottom:isMobile?'max(12px, var(--safe-bottom))':'var(--safe-bottom)',paddingLeft:isMobile?'max(12px, var(--safe-left))':'var(--safe-left)'}}>
      <div className='mobile-modal' style={{...card,padding:isMobile?'14px':'20px',width:isMobile?'calc(100vw - 24px)':'520px',margin:isMobile?'0 auto':'20px',maxHeight:isMobile?'calc(100dvh - 24px)':'90vh',borderRadius:isMobile?'16px':card.borderRadius,overflowY:'auto',overflowX:'hidden',paddingBottom:isMobile?'24px':'20px',boxSizing:'border-box'}}>
        <b style={{color:C.text,fontSize:isMobile?'21px':'15px',display:'block',marginBottom:'4px'}}>{noSupplierReceipt ? 'Приход без поставщика' : 'Накладная'}</b>
        <p style={{color:C.textSec,fontSize:isMobile?'16px':'12px',margin:'0 0 12px'}}>{noSupplierReceipt ? 'Укажите количество и сохраните приход. Файл не обязателен.' : 'Проверьте данные и сохраните'}</p>
        {(newInvoice.photos || []).length > 0 && (
          <div style={{border:'1.5px solid '+C.success,borderRadius:'12px',padding:isMobile?'10px 12px':'8px 10px',marginBottom:'10px',backgroundColor:'rgba(16,185,129,0.12)',color:C.success,fontSize:isMobile?'14px':'12px',fontWeight:700}}>
            📎 Фото накладной прикреплено: {(newInvoice.photos || []).length}
            {Number(newInvoice.pagesCount || 0) > 1 ? ` · страниц: ${newInvoice.pagesCount}` : ''}
          </div>
        )}
        {realScan && (
          <div style={{border:'1.5px solid '+(scanRecognition.method === 'template' ? C.success : C.info),borderRadius:'12px',padding:isMobile?'10px 12px':'8px 10px',marginBottom:'10px',backgroundColor:scanRecognition.method === 'template' ? 'rgba(16,185,129,0.10)' : 'rgba(59,130,246,0.10)',color:C.text,fontSize:isMobile?'14px':'12px',lineHeight:1.45}}>
            <b style={{display:'block',marginBottom:'3px',color:scanRecognition.method === 'template' ? C.success : C.info}}>
              {scanRecognition.label || (scanRecognition.method === 'template' ? 'Распознано по шаблону поставщика' : 'Распознано через AI/OCR')}
            </b>
            <div>{scanRecognition.templateName ? 'Шаблон: ' + scanRecognition.templateName : 'Если поправите строки, поставщика или суммы, можно сохранить это как правило поставщика.'}</div>
            {scanRecognition.supplierName && <div style={{color:C.textSec}}>Поставщик: {scanRecognition.supplierName}</div>}
          </div>
        )}
        {(scanWarnings.length > 0 || isDraftNumber) && (
          <div style={{border:'1.5px solid '+C.warningBorder,borderRadius:'12px',padding:isMobile?'10px 12px':'8px 10px',marginBottom:'10px',backgroundColor:C.warningLight,color:C.warning,fontSize:isMobile?'14px':'12px',lineHeight:1.45}}>
            <b style={{display:'block',marginBottom:'4px'}}>Проверьте распознавание</b>
            {isDraftNumber && <div>Номер не найден на фото: стоит черновой номер, его можно заменить вручную.</div>}
            {scanWarnings.map((warning, index) => <div key={index}>{warning}</div>)}
          </div>
        )}
        <input placeholder='Номер документа *' value={newInvoice.number||''} onChange={e=>patchInvoice({number:e.target.value})} style={inputStyle}/>
        {!inventoryOnly && <input placeholder='Поставщик' value={newInvoice.supplier||newInvoice.newSupplierName||''} onChange={e=>patchInvoice({supplierId:'',supplier:e.target.value,newSupplierName:e.target.value,isNewSupplier:true,scanRecognition:{...scanRecognition,supplierId:0,supplierName:e.target.value}})} style={inputStyle}/>}
        <select value={newInvoice.location||''} onChange={e=>updateLocation(e.target.value)} style={inputStyle}>
          <option value=''>Выберите склад *</option>
          <option value='Основной склад'>📦 Основной склад</option>
          {projects.map(p=><option key={p.id} value={p.name}>🏗️ {p.name}</option>)}
        </select>
        {isMainWarehouse && canReceiveWithoutSupplier && (
          <label style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'12px',border:'1.5px solid '+(inventoryOnly?C.successBorder:C.border),backgroundColor:inventoryOnly?C.successLight:C.bg,borderRadius:'8px',cursor:'pointer',marginBottom:'10px'}}>
            <input type='checkbox' checked={inventoryOnly} onChange={event=>setInventoryOnly(event.target.checked)} style={{accentColor:C.success,marginTop:'2px'}}/>
            <span>
              <b style={{display:'block',color:C.text,fontSize:isMobile?'15px':'13px'}}>Без поставщика и оплаты</b>
              <span style={{display:'block',color:C.textSec,fontSize:isMobile?'13px':'12px',lineHeight:1.45,marginTop:'3px'}}>
                Только приход на основной склад. В бухгалтерию и задолженность поставщику документ не попадёт.
              </span>
            </span>
          </label>
        )}
        <div style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'1fr 1fr',gap:'8px'}}>
          <RussianPeriodField required label="Дата документа" value={newInvoice.date || ''} onChange={date=>patchInvoice({date})} onValidityChange={setDateInputValid} style={inputStyle}/>
          <select value={newInvoice.vat||'Без НДС'} disabled={inventoryOnly} onChange={e=>patchInvoice({vat:e.target.value})} style={{...inputStyle,opacity:inventoryOnly?0.65:1}}>
            <option value='Без НДС'>Без НДС</option>
            {![undefined,'','Без НДС','С НДС 0%','С НДС 5%','С НДС 7%','С НДС 10%','С НДС 20%','С НДС 22%'].includes(newInvoice.vat) && <option value={newInvoice.vat}>{newInvoice.vat}</option>}
            {[0,5,7,10].map(rate=><option key={rate} value={`С НДС ${rate}%`}>{`С НДС ${rate}%`}</option>)}
            <option value='С НДС 20%'>С НДС 20%</option>
            <option value='С НДС 22%'>С НДС 22%</option>
          </select>
        </div>
        {isScannedInvoice && <div>
          <label>Итого по оригиналу, с НДС<input aria-label='Итого по оригиналу, с НДС' type='number' step='0.01' min='0' value={newInvoice.totalWithVat || (itemsTotal > 0 ? itemsTotal : '')} onChange={e=>{ setFormError(''); patchInvoice({totalWithVat:e.target.value,totalBase:Math.round((Number(e.target.value)-Number(newInvoice.totalVat||0))*100)/100}); }} style={inputStyle}/></label>
          {formError && <p role="alert" style={{color:C.danger || '#b42318'}}>{formError}</p>}
          <label>В том числе НДС по оригиналу<input aria-label='В том числе НДС по оригиналу' type='number' step='0.01' min='0' value={newInvoice.totalVat ?? ''} onChange={e=>patchInvoice({totalVat:e.target.value,totalBase:Math.round((Number(newInvoice.totalWithVat||0)-Number(e.target.value))*100)/100})} style={inputStyle}/></label>
        </div>}
        <b style={{color:C.text,fontSize:isMobile?'17px':'13px',display:'block',marginBottom:'8px'}}>Позиции:</b>
        {(newInvoice.items||[]).map((item,idx)=>(
          <div key={idx} style={{display:'grid',gridTemplateColumns:isMobile?'1fr':'2fr 1.2fr 0.7fr 0.7fr 1fr 36px',gap:isMobile?'8px':'4px',marginBottom:isMobile?'12px':'6px',padding:isMobile?'10px':0,border:isMobile?'1px solid '+C.border:'none',borderRadius:isMobile?'12px':0}}>
            <input placeholder='Название' value={item.name} onChange={e=>updateItem(idx,{name:e.target.value})} style={itemInputStyle}/>
            <select value={item.workPackage || ''} onChange={e=>updateItem(idx,{workPackage:e.target.value, estimateWorkValue:'', estimateId:'', estimateItemKey:'', parentWorkKey:'', parentWorkName:'', parentWorkSourceCode:'', sectionName:''})} disabled={!invoiceProject} style={{...itemSelectStyle,opacity:invoiceProject?1:0.65}}>
              <option value=''>{invoiceProject ? 'Раздел' : 'Склад'}</option>
              {packageOptions.map(pkg=><option key={pkg} value={pkg}>{pkg}</option>)}
            </select>
            <div className='mobile-two-cols' style={{display:'grid',gridTemplateColumns:isMobile?'1fr 0.8fr':'1fr',gap:isMobile?'8px':'4px'}}>
              <input placeholder='Кол.' type='number' step='any' inputMode='decimal' value={item.quantity} onChange={e=>updateItem(idx,{quantity:e.target.value})} style={itemInputStyle}/>
              <select value={invoiceUnitSelectValue(item.unit, units)} onChange={e=>updateItem(idx,{unit:e.target.value})} style={itemSelectStyle}>{!(units || []).includes(invoiceUnitSelectValue(item.unit, units)) && invoiceUnitSelectValue(item.unit, units) ? <option value={invoiceUnitSelectValue(item.unit, units)}>{invoiceUnitSelectValue(item.unit, units)}</option> : null}{(units || []).map(u=><option key={u}>{u}</option>)}</select>
            </div>
            <div className='mobile-two-cols' style={{display:'grid',gridTemplateColumns:isMobile?'1fr 1fr':'1fr',gap:isMobile?'8px':'4px'}}>
              <input placeholder='Цена с НДС' type='number' step='any' inputMode='decimal' value={item.price} onChange={e=>updateItem(idx,{price:e.target.value})} style={itemInputStyle}/>
              <input placeholder='Сумма строки' type='number' step='any' inputMode='decimal' value={item.lineTotal||''} onChange={e=>updateItem(idx,{lineTotal:e.target.value})} style={itemInputStyle}/>
            </div>
            <button aria-label="Убрать из списка" title="Убрать из списка" onClick={()=>{const items=newInvoice.items.filter((_,i)=>i!==idx);if(!items.length)items.push(createWarehouseInvoiceItemForm({workPackage:defaultWorkPackage}));setNewInvoice({...newInvoice,items,...(isScannedInvoice?{scanHasManualCorrections:true}:{})});}} style={{...btnR,padding:isMobile?'8px':'4px 6px',fontSize:'11px',alignSelf:'stretch',justifyContent:'center'}}><X size={isMobile?16:12}/></button>
            {invoiceProject && (
              <select value={item.estimateWorkValue || ''} onChange={e=>updateItemWork(idx, e.target.value)} style={{...itemSelectStyle,gridColumn:isMobile?undefined:'1 / span 6'}}>
                <option value=''>Работа сметы, если материал не выделен отдельной строкой</option>
                {workOptionsForItem(item).map(work=><option key={work.value} value={work.value}>{work.label}</option>)}
              </select>
            )}
          </div>
        ))}
        <button onClick={()=>setNewInvoice({...newInvoice,items:[...(newInvoice.items||[]),createWarehouseInvoiceItemForm({workPackage:defaultWorkPackage})],...(isScannedInvoice?{scanHasManualCorrections:true}:{})})} style={{...btnG,fontSize:isMobile?'15px':'12px',padding:isMobile?'10px 14px':'6px 12px',marginBottom:'10px'}}><Plus size={12}/>Ещё позиция</button>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',margin:'8px 0'}}>
          <b style={{color:C.text,fontSize:isMobile?'18px':'13px'}}>Итого: {formatRub(displayTotal)}</b>
        </div>
        {(displayVat > 0 || Number(newInvoice.totalBase||0) > 0) && (
          <div style={{color:C.textSec,fontSize:isMobile?'13px':'11px',lineHeight:1.45,margin:'-4px 0 8px'}}>
            {Number(newInvoice.totalBase||0) > 0 && <div>Без НДС: {formatRub(Number(newInvoice.totalBase||0))}</div>}
            {displayVat > 0 && <div>НДС: {formatRub(displayVat)}</div>}
          </div>
        )}
        <label style={{display:'block', marginTop:'12px'}}><input type="checkbox" checked={newInvoice.physicalReceiptConfirmed === true} onChange={e => patchInvoice({physicalReceiptConfirmed:e.target.checked, ...(e.target.checked && !hasOriginal ? {manualQuantityConfirmed:true, manualEntry:true} : {})}, false)}/>{fileRequired ? 'Подтверждаю фактическое прибытие, проверенные количество и состояние по прикреплённому оригиналу.' : 'Подтверждаю фактическое прибытие, проверенные количество и состояние.'}</label>
        {(saveBlockers.length > 0 || formError || newInvoice.saveError || newInvoice.locationError) && <p role="alert" style={{color:C.danger || '#b42318', fontSize:'13px', margin:'8px 0 0'}}>{saveBlockers.join('. ') || newInvoice.saveError || newInvoice.locationError || formError}</p>}
        <div className='mobile-actions'  style={{display:'flex',gap:'8px',marginTop:'12px',flexWrap:isMobile?'wrap':'nowrap'}}>
          {canRememberTemplate && (
            <button onClick={rememberInvoiceTemplate} disabled={rememberingTemplate || Boolean(newInvoice.date && !dateInputValid)} style={{...btnG,flex:isMobile?'1 1 100%':undefined,justifyContent:'center',borderColor:C.accent,color:C.accent,opacity:rememberingTemplate?0.7:1}}>
              {rememberingTemplate ? 'Сохраняю...' : '🧠 Запомнить исправления'}
            </button>
          )}
          <SubmitButton disabled={saveBlockers.length > 0} onClick={save} style={{...btnO,flex:isMobile?'1 1 100%':undefined,justifyContent:'center'}}><Check size={14}/>Сохранить</SubmitButton>
          <button onClick={()=>setShowScannedInvoiceForm(false)} style={{...btnG,flex:isMobile?'1 1 100%':undefined,justifyContent:'center'}}><X size={14}/>Отмена</button>
        </div>
      </div>
    </div>
  );
}
