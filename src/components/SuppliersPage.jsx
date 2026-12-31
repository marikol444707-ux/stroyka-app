import { checkedWrite } from '../utils/checkedWrite';
import { formatRuDate } from '../utils/ruDate';
import SubmitButton from './common/SubmitButton';
import React from 'react';
import SupplierDocumentButton from '../features/uploads/SupplierDocumentButton';
import CommercialComparison, { QuoteComparisonHint } from './supply/CommercialComparison';
import { Bot, Check, Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { API } from '../api';
import { createRequestForm, createSupplierForm, createSupplierInviteForm } from '../features/supply/supplyInitialForms';
import { groupSuppliers } from '../utils/supplierUtils';
import { offerPartyName } from '../utils/supplyUtils';
import useAsyncSubmit from '../hooks/useAsyncSubmit';
import { formatRub } from '../utils/formatMoney';
import { deliveryWarehouse } from '../utils/deliveryWarehouse';

function SuppliersPage({
  C,
  card,
  inp,
  btnO,
  btnG,
  btnGr,
  btnR,
  btnB,
  badge,
  suppliersTab,
  setSuppliersTab,
  showForm,
  setShowForm,
  editingItem,
  setEditingItem,
  newSupplier,
  setNewSupplier,
  supplierCategories,
  suppliers,
  saveSupplier,
  deleteSupplier,
  loadAll,
  listSearch,
  setListSearch,
  matchSearch,
  setSupplierInviteForm,
  setGeneratedInviteLink,
  setShowSupplierInviteModal,
  newRequest,
  setNewRequest,
  projects,
  getProjectWorkPackageOptions,
  units,
  saveRequest,
  supplyRequests,
  parseSupplyItems,
  renderSupplyRequestOrigin,
  supplyRequestOrigin,
  showOffers,
  setShowOffers,
  cancelRequest,
  newOffer,
  setNewOffer,
  saveOffer,
  supplierOffers,
  isLeadership,
  approveOffer,
  compareResultByReq,
  compareLoadingReqId,
  runCompareKp,
  fileSrc,
  parseOfferItems,
  selectSupplierOffer,
  rejectSupplierOffer,
  withdrawSupplierOffer,
  supplyDeliveries,
  supplyHistory,
}) {
  const {submit: submitRequest, pending: requestPending, error: requestError} = useAsyncSubmit(
    saveRequest,
    'Не удалось создать заявку. Проверьте список заявок перед повторной отправкой.',
  );
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const supplierRequestPackages = typeof getProjectWorkPackageOptions === 'function'
    ? getProjectWorkPackageOptions(newRequest.project)
    : [];
  const supplierGroups = React.useMemo(() => groupSuppliers(suppliers), [suppliers]);
  const supplierRequestDefaultPackage = supplierRequestPackages.length === 1 ? supplierRequestPackages[0] : '';
  const selectedSupplierIdSet = new Set((newRequest.selectedSuppliers || []).map(id => String(id)));
  const supplierGroupIds = supplier => (supplier._supplierIds || [supplier.id]).filter(Boolean);
  const supplierGroupChecked = supplier => supplierGroupIds(supplier).some(id => selectedSupplierIdSet.has(String(id)));
  const toggleRequestSupplier = (supplier, checked) => {
    const groupIds = supplierGroupIds(supplier).map(id => String(id));
    const current = (newRequest.selectedSuppliers || []).filter(Boolean);
    const next = checked
      ? Array.from(new Map([...current, supplier.id].map(id => [String(id), id])).values())
      : current.filter(id => !groupIds.includes(String(id)));
    setNewRequest({...newRequest, selectedSuppliers: next});
  };
  const updateRequestProject = (projectName) => {
    const packages = typeof getProjectWorkPackageOptions === 'function' ? getProjectWorkPackageOptions(projectName) : [];
    const defaultPackage = packages.length === 1 ? packages[0] : '';
    setNewRequest(createRequestForm({
      ...newRequest,
      project: projectName,
      workPackage: defaultPackage,
      items: (newRequest.items || []).map(item => ({...item, workPackage: item.workPackage || defaultPackage})),
    }));
  };

  return (
    <div>
      <div style={{display:'flex',gap:'8px',marginBottom:'20px',flexWrap:'wrap'}}>
        {['active','requests','offers','history'].map(tab=>(
          <button key={tab} disabled={requestPending} onClick={()=>{setSuppliersTab(tab);setShowForm(false);}} style={{...(suppliersTab===tab?btnO:btnG),fontSize:'12px',padding:'7px 14px'}}>
            {{active:'Поставщики',requests:'Заявки',offers:'КП',history:'История'}[tab]}
          </button>
        ))}
      </div>

      {suppliersTab==='active'&&(
        <div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',gap:'8px',flexWrap:'wrap'}}>
            <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Поставщики</b>
            <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
              {isLeadershipUser && <button onClick={()=>{setSupplierInviteForm(createSupplierInviteForm());setGeneratedInviteLink(null);setShowSupplierInviteModal(true);}} style={btnGr}><Plus size={14}/>🔗 Пригласить по ссылке</button>}
              <button onClick={()=>{setShowForm(!showForm);setEditingItem(null);setNewSupplier(createSupplierForm());}} style={btnO}><Plus size={14}/>Добавить вручную</button>
            </div>
          </div>

          {showForm&&(
            <div style={{...card,padding:'20px',marginBottom:'16px'}}>
              <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
                <input placeholder="Название *" value={newSupplier.name} onChange={e=>setNewSupplier({...newSupplier,name:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder="Телефон" value={newSupplier.phone} onChange={e=>setNewSupplier({...newSupplier,phone:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder="Email" value={newSupplier.email} onChange={e=>setNewSupplier({...newSupplier,email:e.target.value})} style={{...inp,marginBottom:0}}/>
                <select value={newSupplier.category} onChange={e=>setNewSupplier({...newSupplier,category:e.target.value})} style={{...inp,marginBottom:0}}>{supplierCategories.map(c=><option key={c}>{c}</option>)}</select>
                <input placeholder="Специализация" value={newSupplier.specialization} onChange={e=>setNewSupplier({...newSupplier,specialization:e.target.value})} style={{...inp,marginBottom:0}}/>
                <select value={newSupplier.status} onChange={e=>setNewSupplier({...newSupplier,status:e.target.value})} style={{...inp,marginBottom:0}}>{['Активный','Неактивный','Заблокирован'].map(s=><option key={s}>{s}</option>)}</select>
              </div>
              <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'12px'}}>
                <SubmitButton onClick={saveSupplier} style={btnO}><Check size={14}/>{editingItem?'Сохранить':'Добавить'}</SubmitButton>
                <button onClick={()=>{setShowForm(false);setEditingItem(null);}} style={btnG}><X size={14}/>Отмена</button>
              </div>
            </div>
          )}

          <div style={{position:'relative',marginBottom:'12px'}}>
            <Search size={14} style={{position:'absolute',left:'10px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
            <input placeholder='🔍 Поиск поставщика' value={listSearch} onChange={e=>setListSearch(e.target.value)} style={{...inp,marginBottom:0,paddingLeft:'32px'}}/>
          </div>

          {supplierCategories.map(cat=>{
            const catSuppliers=supplierGroups.filter(s=>s.category===cat&&matchSearch(listSearch,s.name,s.specialization,s.phone,s.email));
            if(catSuppliers.length===0) return null;
            return (
              <div key={cat} style={{marginBottom:'20px'}}>
                <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'10px',padding:'8px 12px',backgroundColor:C.bg,borderRadius:'8px',border:'1.5px solid '+C.border}}>
                  <b style={{color:C.accent,fontSize:'13px'}}>{'🏭 '+cat}</b>
                  <span style={{color:C.textSec,fontSize:'12px'}}>{'('+catSuppliers.length+')'}</span>
                </div>
                {catSuppliers.map(s=>(
                  <div key={s.id} style={{...card,padding:'14px',marginBottom:'8px',marginLeft:'12px'}}>
                    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                      <div>
                        <b style={{color:C.text,fontSize:'13px'}}>{s.name}</b>
                        <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{s.phone+(s.email?' · '+s.email:'')+(s.specialization?' · '+s.specialization:'')}</p>
                        <div style={{display:'flex',gap:'4px',marginTop:'4px'}}>
                          {[1,2,3,4,5].map(star=>(
                            <span key={star} style={{color:star<=s.rating?'#f59e0b':'#d1d5db',fontSize:'14px',cursor:'pointer'}} onClick={async()=>{if (!await checkedWrite(API+'/suppliers/'+s.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...s,rating:star})})) return false;await loadAll();}}>★</span>
                          ))}
                        </div>
                      </div>
                      <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px'}}>
                        <button aria-label="Редактировать" title="Редактировать" onClick={()=>{setEditingItem(s);setNewSupplier(createSupplierForm(s));setShowForm(true);}} style={{...btnG,padding:'5px 10px'}}><Edit2 size={11}/></button>
                        <button aria-label="Удалить запись" title="Удалить запись" onClick={()=>deleteSupplier(s.id)} style={{...btnR,padding:'5px 10px'}}><Trash2 size={11}/></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}

          {supplierGroups.length===0&&<p style={{color:C.textMuted,textAlign:'center',padding:'30px'}}>Поставщиков нет. Нажмите «Добавить вручную» или «Пригласить по ссылке».</p>}
        </div>
      )}

      {suppliersTab==='requests'&&(
        <div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px'}}>
            <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>Заявки на материалы</b>
            <button onClick={()=>setShowForm(!showForm)} disabled={requestPending} style={btnO}><Plus size={14}/>Новая заявка</button>
          </div>

          {showForm&&(
            <div style={{...card,padding:'20px',marginBottom:'16px'}}>
              <fieldset disabled={requestPending} style={{border:0,padding:0,margin:0,minWidth:0}}>
              <select value={newRequest.project} onChange={e=>updateRequestProject(e.target.value)} style={inp}><option value="">Выберите объект *</option>{projects.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select>
              <input placeholder="Куда доставить материалы (адрес)" maxLength={2000} value={newRequest.deliveryAddress || ''} onChange={e=>setNewRequest({...newRequest,deliveryAddress:e.target.value})} style={inp}/>
              <select aria-label="Категория поставщиков" value={newRequest.category} onChange={e=>setNewRequest({...newRequest,category:e.target.value,selectedSuppliers:[]})} style={inp}><option value="">Без категории — ручной выбор поставщиков</option>{supplierCategories.map(c=><option key={c}>{c}</option>)}</select>
              {newRequest.items.map((item,idx)=>(
                <div key={idx} style={{display:'grid',gridTemplateColumns:'minmax(180px,3fr) minmax(130px,1.5fr) 1fr 1fr auto',gap:'8px',marginBottom:'8px',alignItems:'center'}}>
                  <input placeholder="Материал *" value={item.materialName} onChange={e=>{const items=[...newRequest.items];items[idx]={...items[idx],materialName:e.target.value};setNewRequest({...newRequest,items});}} style={{...inp,marginBottom:0,fontSize:'12px'}}/>
                  <select value={item.workPackage || ''} onChange={e=>{const items=[...newRequest.items];items[idx]={...items[idx],workPackage:e.target.value};setNewRequest({...newRequest,items});}} style={{...inp,marginBottom:0,fontSize:'12px'}}>
                    <option value="">Раздел сметы</option>
                    {supplierRequestPackages.map(pkg=><option key={pkg} value={pkg}>{pkg}</option>)}
                  </select>
                  <input placeholder="Кол-во *" type="number" step="any" inputMode="decimal" value={item.quantity} onChange={e=>{const items=[...newRequest.items];items[idx]={...items[idx],quantity:e.target.value};setNewRequest({...newRequest,items});}} style={{...inp,marginBottom:0,fontSize:'12px'}}/>
                  <select value={item.unit} onChange={e=>{const items=[...newRequest.items];items[idx]={...items[idx],unit:e.target.value};setNewRequest({...newRequest,items});}} style={{...inp,marginBottom:0,fontSize:'12px'}}>{units.map(u=><option key={u}>{u}</option>)}</select>
                  <button aria-label="Убрать из списка" title="Убрать из списка" onClick={()=>setNewRequest({...newRequest,items:newRequest.items.filter((_,i)=>i!==idx)})} style={{...btnR,padding:'5px 8px'}}><X size={12}/></button>
                </div>
              ))}
              <button onClick={()=>setNewRequest({...newRequest,items:[...newRequest.items,{materialName:'',quantity:'',unit:'шт',workPackage:supplierRequestDefaultPackage}]})} style={{...btnG,fontSize:'12px',marginBottom:'12px'}}><Plus size={13}/>Строка</button>
              <textarea placeholder="Примечания" value={newRequest.notes} onChange={e=>setNewRequest({...newRequest,notes:e.target.value})} style={{...inp,height:'60px',resize:'vertical'}}/>
              {newRequest.category ? (
                <p style={{color:C.text,fontSize:'13px'}}>После утверждения запрос КП получат все активные поставщики категории «{newRequest.category}». Если совпадений нет, выберите поставщиков вручную после утверждения.</p>
              ) : <>
                <b style={{color:C.text,fontSize:'13px',display:'block',marginBottom:'8px'}}>Отправить поставщикам:</b>
                {supplierGroups.map(s=>{
                  const checked = supplierGroupChecked(s);
                  return (
                  <label key={s.id} style={{display:'flex',alignItems:'center',gap:'8px',padding:'8px',cursor:'pointer',borderRadius:'6px',marginBottom:'4px',backgroundColor:checked?C.accentLight:'transparent'}}>
                    <input type="checkbox" checked={checked} onChange={e=>toggleRequestSupplier(s, e.target.checked)} style={{accentColor:C.accent}}/>
                    <span style={{fontSize:'13px',color:C.text}}>{s.name}</span>
                    <span style={{fontSize:'11px',color:C.textSec}}>{s.category}</span>
                    {s._duplicateCount > 1 && <span style={{fontSize:'10px',color:C.warning,marginLeft:'auto'}}>дублей: {s._duplicateCount}</span>}
                  </label>
                  );
                })}
                {newRequest.selectedSuppliers.length===0&&(
                  <p style={{color:C.warning,fontSize:'12px',margin:'6px 0 0'}}>Поставщики не выбраны: заявка создастся внутри снабжения, но никому не уйдёт.</p>
                )}
              </>}
              {requestError && <p role="alert" style={{color:C.danger,fontSize:'12px'}}>{requestError}</p>}
              <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',marginTop:'12px'}}>
                <button onClick={submitRequest} disabled={requestPending} aria-busy={requestPending} style={btnO}><Check size={14}/>{requestPending?'Создание…':'Создать заявку'}</button>
                <button onClick={()=>setShowForm(false)} disabled={requestPending} style={btnG}><X size={14}/>Отмена</button>
              </div>
              </fieldset>
            </div>
          )}

          {supplyRequests.map(req=>{
            const items=parseSupplyItems(req);
            const approvedStatus=['Утверждено','Утверждена','Поставлено'].includes(req.status);
            const canceledStatus=req.status==='Отменена';
            return (
              <div key={req.id} style={{...card,padding:'14px',marginBottom:'8px'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap'}}>
                  <div style={{flex:'1 1 260px'}}>
                    {items.length<=1?(()=>{const it=items[0]||{materialName:req.materialName,quantity:req.quantity,unit:req.unit};return(<><b style={{color:C.text,fontSize:'13px'}}>{it.materialName}</b><p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{it.quantity+' '+it.unit+' · '+req.project+(req.category?' · '+req.category:'')}</p></>);})():(<><b style={{color:C.text,fontSize:'13px'}}>📋 Заявка из {items.length} позиций</b><ol style={{margin:'4px 0 6px',paddingLeft:'18px',color:C.text,fontSize:'12px'}}>{items.map((it,i)=><li key={i}>{it.materialName} <span style={{color:C.textSec}}>— {it.quantity} {it.unit}</span></li>)}</ol><p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{req.project+(req.category?' · '+req.category:'')}</p></>)}
                    <p style={{color:C.textMuted,margin:'0',fontSize:'11px'}}>{req.date+' · '+req.createdBy}</p>
                    {renderSupplyRequestOrigin(req,{compact:true})}
                    {req.notes&&!supplyRequestOrigin(req)&&<p style={{color:C.textSec,margin:'4px 0 0',fontSize:'11px',fontStyle:'italic'}}>«{req.notes}»</p>}
                  </div>
                  <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
                    <span style={badge(approvedStatus?C.success:canceledStatus?C.danger:C.warning,approvedStatus?C.successLight:canceledStatus?C.dangerLight:C.warningLight,approvedStatus?C.successBorder:canceledStatus?C.dangerBorder:C.warningBorder)}>{req.status}</span>
                    {req.status==='Новая'&&(<><button onClick={()=>setShowOffers(showOffers===req.id?null:req.id)} style={{...btnB,padding:'4px 10px',fontSize:'11px'}}>КП</button><SubmitButton pendingLabel="Отменяем…" onClick={()=>cancelRequest(req.id)} style={{...btnR,padding:'4px 10px',fontSize:'11px'}}>Отменить</SubmitButton></>)}
                  </div>
                </div>
                {showOffers===req.id&&(
                  <div style={{borderTop:'1.5px solid '+C.border,paddingTop:'12px',marginTop:'10px'}}>
                    <b style={{color:C.text,fontSize:'12px',display:'block',marginBottom:'10px'}}>Добавить КП:</b>
                    <div className="grid-3-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'8px',marginBottom:'10px'}}>
                      <select value={newOffer.supplierId} onChange={e=>setNewOffer({...newOffer,supplierId:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}><option value="">Поставщик</option>{supplierGroups.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
                      <input placeholder="Цена за ед. *" type="number" step="any" inputMode="decimal" value={newOffer.pricePerUnit} onChange={e=>setNewOffer({...newOffer,pricePerUnit:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}/>
                      <input placeholder="Срок поставки (дней) *" type="number" step="any" inputMode="decimal" value={newOffer.deliveryDays} onChange={e=>setNewOffer({...newOffer,deliveryDays:e.target.value})} style={{...inp,marginBottom:0,fontSize:'12px'}}/>
                    </div>
                    <SubmitButton onClick={()=>saveOffer(req.id)} style={{...btnO,fontSize:'12px',padding:'6px 14px',marginBottom:'12px'}}><Plus size={12}/>Добавить КП</SubmitButton>
                    {supplierOffers.filter(o=>o.requestId===req.id).map(o=>{
                      const supplierName=offerPartyName(o,suppliers);
                      const hasPrice = Number(o.pricePerUnit||0) > 0;
                      return (
                        <div key={o.id} style={{padding:'10px',backgroundColor:C.bg,borderRadius:'8px',marginBottom:'6px',border:'1.5px solid '+C.border,display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
                          <div style={{flex:1,minWidth:'180px'}}>
                            <b style={{fontSize:'12px',color:C.text}}>{supplierName}</b>
                            {hasPrice
                              ? <p style={{color:C.textSec,margin:'2px 0',fontSize:'11px'}}>{'Цена: '+formatRub(Number(o.pricePerUnit||0)) + '/ед · Итого: '+formatRub(Number(o.totalPrice||0))+(o.deliveryDays?' · '+o.deliveryDays+' дней':'')+(o.notes?' · '+o.notes:'')}</p>
                              : <p style={{color:C.textMuted,margin:'2px 0',fontSize:'11px',fontStyle:'italic'}}>⏳ Ждём ответ поставщика</p>}
                          </div>
                          {o.status==='Ожидает'&&isLeadershipUser&&hasPrice&&<SubmitButton onClick={()=>approveOffer(o)} style={{...btnGr,padding:'4px 10px',fontSize:'11px'}}><Check size={11}/>Утвердить</SubmitButton>}
                          {o.status==='Утверждено'&&<span style={badge(C.success,C.successLight,C.successBorder)}>✅ Заказ уже создан</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {supplyRequests.length===0&&<p style={{color:C.textMuted,textAlign:'center',padding:'30px'}}>Заявок нет</p>}
        </div>
      )}

      {suppliersTab==='offers'&&(
        <div>
          <h3 style={{color:C.text,marginBottom:'15px',fontSize:'15px',fontWeight:'700'}}>📊 Коммерческие предложения по заявкам</h3>
          {(supplierOffers||[]).length===0 && <div style={{...card,padding:'30px',textAlign:'center',color:C.textMuted}}>КП пока нет.<br/><span style={{fontSize:'12px'}}>Они появятся когда вы запросите их у поставщиков из раздела «🛒 Снабжение».</span></div>}
          {(()=>{
            const byReq = new Map();
            (supplierOffers||[]).forEach(o => {
              if (!byReq.has(o.requestId)) byReq.set(o.requestId, []);
              byReq.get(o.requestId).push(o);
            });
            if (byReq.size === 0) return null;
            return Array.from(byReq.entries()).map(([reqId, offers]) => {
              const req = supplyRequests.find(r => r.id === reqId);
              if (!req) return null;
              const items = parseSupplyItems(req);
              const isMulti = items.length > 1;
              const titleText = isMulti ? ('📋 Заявка из '+items.length+' позиций') : (items[0]?.materialName || req.materialName || '—');
              const winner = offers.find(o => o.status === 'Утверждено');
              const receivedOffers = offers.filter(o => o.status === 'Получено' || o.status === 'Утверждено');
              const compareResult = compareResultByReq[req.id];
              const compareLoading = compareLoadingReqId === req.id;
              return (
                <div key={reqId} style={{...card,padding:'16px',marginBottom:'14px'}}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px',flexWrap:'wrap',marginBottom:'12px'}}>
                    <div>
                      <b style={{color:C.text,fontSize:'15px'}}>{titleText}</b>
                      <p style={{color:C.textSec,margin:'3px 0',fontSize:'12px'}}>🏗 {req.project||'—'} · {offers.length} КП {winner?' · ✅ выбрано':''}</p>
                      {isMulti && (<ol style={{margin:'4px 0 0',paddingLeft:'18px',color:C.textSec,fontSize:'11px'}}>{items.map((it,i)=>(<li key={i} style={{marginBottom:'1px'}}>{it.materialName} <span>— {it.quantity} {it.unit}</span></li>))}</ol>)}
                      {renderSupplyRequestOrigin(req,{compact:true})}
                    </div>
                    {isLeadershipUser && !winner && (
                      <button onClick={()=>runCompareKp(req.id)} disabled={compareLoading || receivedOffers.length < 2} style={{...btnGr,padding:'5px 12px',fontSize:'12px',opacity:compareLoading?0.6:1}}>
                        <Bot size={12}/>{compareLoading?'Сравниваем предложения…':'Сравнить предложения'}
                      </button>
                    )}
                  </div>

                  {isLeadershipUser && !winner && <QuoteComparisonHint C={C} count={receivedOffers.length}/>}
                  <CommercialComparison C={C} compareResult={compareResult} hasSelectedOffer={Boolean(winner)} onShowOffer={id => { const card = document.getElementById(`comparison-${req.id}-offer-${id}`); card?.scrollIntoView({ block: 'center' }); card?.focus({ preventScroll: true }); }} />

                  {offers.map(o => {
                    const supplierName = offerPartyName(o, suppliers);
                    const isRecommended = !compareResult?.error && compareResult?.bestOfferId === o.id && o.status === 'Получено';
                    const hasPrice = Number(o.pricePerUnit||0) > 0;
                    const stC = o.status==='Утверждено'?C.success:o.status==='Отклонено'?C.danger:o.status==='Отозвано'?C.textMuted:o.status==='Получено'?C.info:C.warning;
                    const stBg = o.status==='Утверждено'?C.successLight:o.status==='Отклонено'?C.dangerLight:o.status==='Отозвано'?C.bg:o.status==='Получено'?C.infoLight:C.warningLight;
                    const stBd = o.status==='Утверждено'?C.successBorder:o.status==='Отклонено'?C.dangerBorder:o.status==='Отозвано'?C.border:o.status==='Получено'?C.infoBorder:C.warningBorder;
                    return (
                      <div id={`comparison-${req.id}-offer-${o.id}`} tabIndex={-1} key={o.id} style={{padding:'10px 12px',backgroundColor:stBg,borderRadius:'6px',marginBottom:'6px',border:'1.5px solid '+stBd}}>
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'8px',flexWrap:'wrap'}}>
                          <div style={{flex:'1 1 220px'}}>
                            <b style={{color:C.text,fontSize:'13px'}}>{supplierName}{isRecommended&&<span style={{marginLeft:'6px',fontSize:'12px',color:C.success}}>Лучшее по сравнению</span>}</b>
                            {hasPrice
                              ? (<p style={{color:C.text,margin:'2px 0',fontSize:'12px'}}>{isMulti ? ('Итого за пакет: '+formatRub(Number(o.totalPrice||o.pricePerUnit||0))) : (formatRub(Number(o.pricePerUnit||0)) + '/ед · итого '+formatRub(Number(o.totalPrice||0)))}{o.deliveryDays?' · '+o.deliveryDays+' дн.':''}</p>)
                              : o.status === 'Ожидает ответа' && <p style={{color:C.textMuted,margin:'2px 0',fontSize:'12px',fontStyle:'italic'}}>⏳ Поставщик ещё не ответил</p>}
                            {o.paymentTerms && <p style={{color:C.textMuted,margin:0,fontSize:'11px'}}>💳 {o.paymentTerms}{o.vatIncluded===false?' · без НДС':' · с НДС'}{o.validUntil?' · до '+formatRuDate(o.validUntil):''}</p>}
                            {o.supplierMessage && <p style={{color:C.textSec,margin:'4px 0 0',fontSize:'11px',fontStyle:'italic'}}>💬 «{o.supplierMessage}»</p>}
                            {o.pdfUrl && <SupplierDocumentButton url={o.pdfUrl} fileSrc={fileSrc} label="Открыть предложение"/>}
                            {(()=>{const ki=parseOfferItems(o); if (ki.length<2) return null; return (
                              <details style={{marginTop:'6px'}}>
                                <summary style={{cursor:'pointer',fontSize:'11px',color:C.accent,fontWeight:'600'}}>📋 Разбивка по позициям ({ki.length})</summary>
                                <table style={{width:'100%',borderCollapse:'collapse',fontSize:'11px',marginTop:'6px'}}>
                                  <thead><tr style={{backgroundColor:C.bg}}>
                                    <th style={{padding:'4px 6px',textAlign:'left',color:C.textSec,fontWeight:'600'}}>Материал</th>
                                    <th style={{padding:'4px 6px',textAlign:'center',color:C.textSec,fontWeight:'600'}}>Кол-во</th>
                                    <th style={{padding:'4px 6px',textAlign:'right',color:C.textSec,fontWeight:'600'}}>Цена/ед</th>
                                    <th style={{padding:'4px 6px',textAlign:'right',color:C.textSec,fontWeight:'600'}}>Сумма</th>
                                  </tr></thead>
                                  <tbody>
                                    {ki.map((it,i)=>(
                                      <tr key={i}>
                                        <td style={{padding:'3px 6px',color:C.text}}>{it.materialName}</td>
                                        <td style={{padding:'3px 6px',color:C.text,textAlign:'center'}}>{it.quantity} {it.unit}</td>
                                        <td style={{padding:'3px 6px',color:C.text,textAlign:'right'}}>{formatRub(Number(it.pricePerUnit||0))}</td>
                                        <td style={{padding:'3px 6px',color:C.text,textAlign:'right',fontWeight:'600'}}>{formatRub(Number(it.totalPrice||it.pricePerUnit*it.quantity||0))}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </details>
                            );})()}
                          </div>
                          <div style={{display:'flex',gap:'4px',alignItems:'center',flexWrap:'wrap'}}>
                            <span style={badge(stC,stBg,stBd)}>{o.status||'—'}</span>
                            {o.status==='Утверждено' && <span style={{fontSize:'11px',color:C.success}}>Заказ поставщику уже создан</span>}
                            {o.status==='Получено' && isLeadershipUser && (<>
                              <SubmitButton pendingLabel="Выбираем…" onClick={()=>selectSupplierOffer(o.id)} style={{...btnGr,padding:'3px 8px',fontSize:'11px'}}><Check size={11}/>Выбрать</SubmitButton>
                              <SubmitButton aria-label="Отклонить" title="Отклонить" onClick={()=>rejectSupplierOffer(o.id)} style={{...btnR,padding:'3px 8px',fontSize:'11px'}}><X size={11}/></SubmitButton>
                            </>)}
                            {o.status==='Ожидает ответа' && isLeadershipUser && (
                              <button onClick={()=>withdrawSupplierOffer(o.id,'Отозвать запрос КП у поставщика?')} style={{...btnG,padding:'3px 8px',fontSize:'11px'}}><X size={11}/>Отозвать</button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            });
          })()}
        </div>
      )}

      {suppliersTab==='history'&&(
        <div>
          <h3 style={{color:C.text,marginBottom:'15px',fontSize:'15px',fontWeight:'700'}}>История поставок</h3>
          {(supplyDeliveries||[]).map(d=>(
            <div key={d.id} style={{...card,padding:'14px',marginBottom:'8px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap'}}>
                <div>
                  <b style={{fontSize:'13px',color:C.text}}>{d.materialName}</b>
                  <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{(d.receivedQuantity||d.shippedQuantity||d.plannedQuantity)+' '+d.unit+' · '+deliveryWarehouse(d.project || d.projectName || '', d.deliveryWarehouseTarget || d.warehouseTarget).label+' · накл. '+(d.waybillNumber||'—')}</p>
                  <p style={{color:C.textSec,margin:'0',fontSize:'11px'}}>{'Поставщик: '+(d.supplierName||suppliers.find(s=>s.id===d.supplierId)?.name||'—')+(d.receivedBy?' · принял '+d.receivedBy:'')}</p>
                </div>
                <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
                  <b style={{color:C.success,fontSize:'13px'}}>{formatRub(Number(d.totalPrice||0))}</b>
                  <span style={badge(d.status==='Принято'?C.success:d.status==='Проблема'?C.danger:C.warning,d.status==='Принято'?C.successLight:d.status==='Проблема'?C.dangerLight:C.warningLight,d.status==='Принято'?C.successBorder:d.status==='Проблема'?C.dangerBorder:C.warningBorder)}>{d.status}</span>
                </div>
              </div>
            </div>
          ))}
          {(supplyDeliveries||[]).length===0 && supplyHistory.map(d=>(
            <div key={d.id} style={{...card,padding:'14px',marginBottom:'8px',opacity:0.75}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <div>
                  <b style={{fontSize:'13px',color:C.text}}>{d.materialName}</b>
                <p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{d.quantity+' '+d.unit+' · '+deliveryWarehouse(d.project || d.projectName || '', d.deliveryWarehouseTarget || d.warehouseTarget).label+' · '+d.date}</p>
                  <p style={{color:C.textSec,margin:'0',fontSize:'11px'}}>Старая запись истории. Новые поставки принимаются через «Снабжение → Поставки и приёмка».</p>
                </div>
                <span style={badge(C.textMuted,C.bg,C.border)}>{d.status}</span>
              </div>
            </div>
          ))}
          {supplyHistory.length===0&&<p style={{color:C.textMuted,textAlign:'center',padding:'30px'}}>Истории нет</p>}
        </div>
      )}
    </div>
  );
}

export default SuppliersPage;
