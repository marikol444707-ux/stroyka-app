import SubmitButton from './common/SubmitButton';
import React, {useState} from 'react';
import useMaterialOptions from '../features/supply/useMaterialOptions';
import { Check, Plus, X } from 'lucide-react';
import useAsyncSubmit from '../hooks/useAsyncSubmit';
import { SUPPLIER_CATEGORIES } from '../constants/catalogs';
import SupplyTemplates from '../features/supply/SupplyTemplates';
import { templateItemsForProject } from '../features/supply/templateItems';
import { formatRub } from '../utils/formatMoney';
import SupplyDestinationField from './supply/SupplyDestinationField';
function SupplyRequestForm({
  API, companyContext, user,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnR,
  role,
  newSupplyReq,
  setNewSupplyReq,
  priceHints,
  fetchPriceHint,
  UNITS,
  projects,
  getProjectWorkPackageOptions,
  renderSupplyPlanningHint,
  createSupplyReq,
  setShowSupplyForm,
}) {
  const {submit, pending, error} = useAsyncSubmit(
    createSupplyReq,
    'Не удалось создать заявку. Проверьте список заявок перед повторной отправкой.',
  );
  const items = newSupplyReq.items || [];
  const [attempted, setAttempted] = useState(false);
  const options = useMaterialOptions(API, companyContext, projects, newSupplyReq.project, user?.id);
  const invalidQuantity = item => !(Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0);
  const submitValid = () => {
    setAttempted(true);
    if (items.some(row => !row.materialName?.trim() || invalidQuantity(row))) return;
    return submit();
  };
  const headerPackages = typeof getProjectWorkPackageOptions === 'function'
    ? getProjectWorkPackageOptions(newSupplyReq.project)
    : [];
  const packageOptions = [...new Set([...headerPackages, ...options.rows.map(row => row.workPackage).filter(Boolean)])];
  const defaultWorkPackage = packageOptions.length === 1 ? packageOptions[0] : '';

  const updateItem = (idx, patch) => {
    const nextItems = [...items];
    nextItems[idx] = {...nextItems[idx], ...patch};
    // A single estimate header may have supplied a misleading default. Resolve
    // only a unique exact name + unit, never pick the first of several packages.
    const line = nextItems[idx];
    if (patch.materialName !== undefined && patch.workPackage === undefined
        && (!line.workPackage || (headerPackages.length === 1 && line.workPackage === headerPackages[0]))) {
      const candidates = options.rows.filter(row => row.materialName === line.materialName.trim() && row.unit === line.unit);
      if (candidates.length === 1) line.workPackage = candidates[0].workPackage;
    }
    setNewSupplyReq({...newSupplyReq, items: nextItems});
  };

  const removeItem = (idx) => {
    setNewSupplyReq({...newSupplyReq, items: items.filter((_, i) => i !== idx)});
  };

  const addItem = () => {
    setNewSupplyReq({...newSupplyReq, items: [...items, {materialName:'',quantity:'',unit:'шт',workPackage:defaultWorkPackage}]});
  };

  const updateProject = (projectName) => {
    const nextPackages = typeof getProjectWorkPackageOptions === 'function'
      ? getProjectWorkPackageOptions(projectName)
      : [];
    const nextDefault = nextPackages.length === 1 ? nextPackages[0] : '';
    setNewSupplyReq({
      ...newSupplyReq,
      project: projectName,
      deliveryWarehouseTarget: undefined,
      workPackage: nextDefault,
      items: templateItemsForProject(items, nextPackages),
    });
  };

  return (
    <div style={{...card,padding:'20px',marginBottom:'16px'}}>
      <fieldset disabled={pending} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <b style={{color:C.text,fontSize:'14px',display:'block',marginBottom:'10px'}}>📝 Новая заявка на материал</b>
      <div className="supply-request-object">
        <select value={newSupplyReq.project} onChange={e=>updateProject(e.target.value)} style={{...inp,marginBottom:0}}>
          <option value="">Объект *</option>
          {projects.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
        <select value={newSupplyReq.urgency} onChange={e=>setNewSupplyReq({...newSupplyReq,urgency:e.target.value})} style={{...inp,marginBottom:0}}>
          <option value="низкая">🟢 Низкая</option>
          <option value="обычная">🟡 Обычная</option>
          <option value="срочная">🔴 Срочная</option>
        </select>
      </div>
      <SupplyDestinationField project={newSupplyReq.project} role={companyContext?.selectedCompany?.role || role}
        value={newSupplyReq.deliveryWarehouseTarget} disabled={pending} style={inp}
        onChange={deliveryWarehouseTarget=>setNewSupplyReq({...newSupplyReq, deliveryWarehouseTarget})}/>
      <SupplyTemplates API={API} companyContext={companyContext} user={user} C={C}
        draft={newSupplyReq} setDraft={setNewSupplyReq} disabled={pending}
        getProjectWorkPackageOptions={getProjectWorkPackageOptions} />
      <p>Для автоматического запроса КП после утверждения выберите категорию поставщиков.</p>
      <select aria-label="Категория поставщиков" style={inp} value={newSupplyReq.category || ''}
        onChange={e => setNewSupplyReq({...newSupplyReq, category:e.target.value})}>
        <option value="">Без категории — ручной выбор поставщиков</option>
        {SUPPLIER_CATEGORIES.map(category => <option key={category}>{category}</option>)}
      </select>
      {items.map((it,idx)=>{
        const term = it.materialName?.trim().toLocaleLowerCase('ru-RU');
        const candidates = term ? options.rows.filter(row => row.materialName.toLocaleLowerCase('ru-RU').includes(term)) : [];
        const scoped = candidates.filter(row => !it.workPackage || it.workPackage === row.workPackage);
        const headerDefault = headerPackages.length === 1 && it.workPackage === headerPackages[0];
        const matches = headerDefault && !scoped.length ? candidates : scoped;
        const exact = matches.find(row => row.materialName === it.materialName && row.unit === it.unit && row.workPackage === it.workPackage);
        const draftQuantity = exact && items
          .filter(x => x.materialName?.trim() === exact.materialName && x.unit === exact.unit && x.workPackage === exact.workPackage)
          .reduce((total,x) => total + (Number(x.quantity) || 0), 0);
        const excess = exact?.planQuantity != null ? Number((draftQuantity - exact.planQuantity).toFixed(8)) : 0;
        const badName = attempted && !term;
        const badAmount = attempted && invalidQuantity(it);
        const hint = priceHints[(it.materialName||'').trim()];
        return (
          <React.Fragment key={idx}>
            <div className="supply-request-item">
              <select value={it.workPackage || ''} onChange={e=>updateItem(idx,{workPackage:e.target.value})} style={{...inp,marginBottom:0,fontSize:'13px'}}>
                <option value="">Раздел сметы</option>
                {packageOptions.map(pkg=><option key={pkg} value={pkg}>{pkg}</option>)}
              </select>
              <input placeholder="Материал *" aria-invalid={badName} value={it.materialName} onBlur={e=>{ if (role !== 'кладовщик') fetchPriceHint?.(e.target.value); }} onChange={e=>updateItem(idx,{materialName:e.target.value})} style={{...inp,...(badName ? {outline:'2px solid '+C.danger} : {}),marginBottom:0,fontSize:'13px'}}/>
              <input placeholder="Кол-во *" type="number" step="any" inputMode="decimal" aria-invalid={badAmount} value={it.quantity} onChange={e=>updateItem(idx,{quantity:e.target.value})} style={{...inp,...(badAmount ? {outline:'2px solid '+C.danger} : {}),marginBottom:0,fontSize:'13px'}}/>
              <select value={it.unit} onChange={e=>updateItem(idx,{unit:e.target.value})} style={{...inp,marginBottom:0,fontSize:'13px'}}>
                {[...new Set([...UNITS, it.unit].filter(Boolean))].map(u=><option key={u}>{u}</option>)}
              </select>
              {items.length>1
                ? <button aria-label="Убрать из списка" title="Убрать из списка" onClick={()=>removeItem(idx)} style={{...btnR,padding:'5px 8px'}}><X size={12}/></button>
                : <span style={{width:'30px'}}/>}
            </div>
            {badName && <p role="alert" style={{color:C.danger}}>В строке {idx+1} укажите материал</p>}
            {badAmount && <p role="alert" style={{color:C.danger}}>В строке {idx+1} укажите количество больше нуля</p>}
            {(exact ? [exact] : matches.slice(0, 6)).map(row => (
              <div key={JSON.stringify([row.materialName,row.unit,row.workPackage])}>
                {!exact && <SubmitButton type="button" style={btnG} onClick={() =>
                  updateItem(idx, {materialName:row.materialName, unit:row.unit, workPackage:row.workPackage})}>
                  {row.materialName} · {row.unit} · {row.workPackage}
                </SubmitButton>}
                {row.planQuantity != null && <span> По смете {row.planQuantity} {row.unit} </span>}
                {excess > 0 && <span role="alert" style={{color:C.danger}}>В заявке сверх сметы {excess} {row.unit}. </span>}
                {row.available > 0 && <span>На складе {row.available} {row.unit} · можно запросить выдачу</span>}
              </div>
            ))}
            {role !== 'кладовщик' && hint && hint.stats && (
              <div style={{fontSize:'11px',color:C.textSec,margin:'0 0 8px 2px'}}>
                💰 Раньше брали: от <b style={{color:C.success}}>{formatRub(hint.stats.min)}</b> до {formatRub(hint.stats.max)}, в среднем {formatRub(hint.stats.avg)}
                {hint.catalog && hint.catalog[0] && <span> · мин. в каталоге: {formatRub(hint.catalog[0].price)} ({hint.catalog[0].supplierName})</span>}
              </div>
            )}
            {hint && hint.stats===null && <div style={{fontSize:'11px',color:C.textMuted,margin:'0 0 8px 2px'}}>💡 По этому материалу истории цен пока нет</div>}
            {matches.length > 0 && !exact
              ? <p role="status">Выберите строку из сметы. Единица и план подставятся автоматически.</p>
              : renderSupplyPlanningHint(it,idx,Boolean(exact))}
          </React.Fragment>
        );
      })}

      <button onClick={addItem} style={{...btnG,fontSize:'12px',marginBottom:'12px'}}><Plus size={12}/>Добавить строку</button>
      <textarea placeholder="Комментарий (для чего, особенности)" value={newSupplyReq.notes} onChange={e=>setNewSupplyReq({...newSupplyReq,notes:e.target.value})} style={{...inp,height:'60px',resize:'vertical'}}/>

      <div style={{padding:'10px 12px',backgroundColor:C.infoLight||C.warningLight,border:'1.5px solid '+(C.infoBorder||C.warningBorder),borderRadius:'8px',marginBottom:'12px',fontSize:'12px',color:C.text}}>
        Материал вне сметы можно добавить вручную. Такую заявку поставщикам отправят только после решения директора. Для заявки по смете достаточно одного подтверждения от прораба, главного инженера, снабженца, замдиректора или директора. После утверждения система запросит КП у всех активных поставщиков указанной категории. При отсутствии совпадений поставщиков вручную выберет снабженец, заместитель или директор.
      </div>
      {options.error && <p role="status">Не удалось загрузить материалы сметы. Проверьте название и единицу вручную.</p>}
      {error && <p role="alert" style={{color:C.danger,fontSize:'12px'}}>{error}</p>}
      <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap'}}>
        <button onClick={submitValid} disabled={pending} aria-busy={pending} style={btnO}><Check size={14}/>{pending?'Создание…':'Создать заявку'}</button>
        <button onClick={()=>setShowSupplyForm(false)} disabled={pending} style={btnG}><X size={14}/>Отмена</button>
      </div>
      </fieldset>
    </div>
  );
}

export default SupplyRequestForm;
