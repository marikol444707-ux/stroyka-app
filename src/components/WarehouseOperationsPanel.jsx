import WarehouseProjectEmpty from './WarehouseProjectEmpty';
import InventoryFormButtons from '../features/inventory-reconciliation/InventoryFormButtons';
import { checkedWrite } from '../utils/checkedWrite';
import SubmitButton from './common/SubmitButton';
import { warehouseStamp, useCompanyZone } from '../utils/moscowTime';
import React from 'react';
import { Check, Edit2, Eye, Plus, Trash2, X } from 'lucide-react';
import { API } from '../api';
import { createToolForm } from '../features/warehouse/warehouseInitialForms';
import WarehouseMovementSource from './WarehouseMovementSource';
import { identifiedInvoiceLines } from '../utils/warehouseInvoiceSource';
import { formatRub } from '../utils/formatMoney';
import { formatRuDate } from '../utils/ruDate';
import FormErrorNotice from './common/FormErrorNotice';

export default function WarehouseOperationsPanel({
  warehouseTab,
  companyContext,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnGr,
  btnR,
  badge,
  tbl,
  tblH,
  tblC,
  showForm,
  setShowForm,
  projects,
  visibleActiveProjects,
  warehouseProjectsStatus,
  warehouseMain,
  materials,
  warehouseInvoices = [],
  warehouseMovements,
  newMovement,
  setNewMovement,
  applyWarehouseMovement,
  buildMovementDoc,
  showPreview,
  toolsTab,
  setToolsTab,
  editingItem,
  setEditingItem,
  newTool,
  setNewTool,
  saveTool,
  deleteTool,
  tools,
  toolHistory,
  isProrab,
  setShowIssueToolModal,
  setShowReturnToolModal,
  TOOL_STATUSES,
  newInventory,
  setNewInventory,
  selectedInventory,
  setSelectedInventory,
  inventory,
  buildInventoryDoc,
  refreshData,
  user,
  isMobile = false,
}) {
  const zone=useCompanyZone();
  const [inventoryError,setInventoryError]=React.useState('');
  const [inventoryBusy,setInventoryBusy]=React.useState(false);
  const [inventoryWrites,setInventoryWrites]=React.useState(0);
  const [movementSearch, setMovementSearch] = React.useState('');
  const [selectedOnly, setSelectedOnly] = React.useState(false);
  const [movementBusy, setMovementBusy] = React.useState(false);
  const [movementPrintError, setMovementPrintError] = React.useState('');
  const movementReviewRef = React.useRef(null);
  const touchCompact = typeof window !== 'undefined'
    && (window.visualViewport?.width || window.innerWidth || 0) < 1100
    && (
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
      || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''))
    );
  const compactRows = isMobile || touchCompact || (typeof window !== 'undefined' && window.innerWidth < 1150);

  if (warehouseTab === 'move') {
    const visibleProjects = visibleActiveProjects(projects);
    const printSavedMovement = movement => {
      if (!movement.documentSnapshot) return;
      showPreview(buildMovementDoc(movement, [movement]), 'Накладная М-11');
    };
    const sourceMaterials = newMovement.fromLocation === 'Основной склад'
      ? warehouseMain
      : materials.filter(material => material.project === newMovement.fromLocation);
    const movementMaterialKey = (material = {}) => [
      material.id || '',
      material.name || '',
      material.project || '',
      material.workPackage || material.work_package || '',
      material.unit || '',
    ].join('|');
    const selectedMaterials = newMovement.selectedMaterials || [];
    const positionWord = selectedMaterials.length % 10 === 1 && selectedMaterials.length % 100 !== 11
      ? 'позицию'
      : ([2, 3, 4].includes(selectedMaterials.length % 10) && ![12, 13, 14].includes(selectedMaterials.length % 100) ? 'позиции' : 'позиций');
    const invalidQuantityCount = selectedMaterials.filter(item => !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0).length;
    const canSubmitMovement = Boolean(newMovement.toLocation && selectedMaterials.length && !invalidQuantityCount && !movementBusy);
    const submitMovement = async (print = false) => {
      if (!canSubmitMovement) return;
      setMovementPrintError('');
      setMovementBusy(true);
      try {
        const result = await applyWarehouseMovement();
        if (!print || !result?.success) return;
        const printedRows = result.movements;
        if (!Array.isArray(printedRows) || printedRows.length !== selectedMaterials.length
          || printedRows.some(row => !row?.id || !row.documentSnapshot)) {
          setMovementPrintError('Накладная не получена. Проверьте перемещение в истории и откройте М-11 оттуда.');
          return;
        }
        showPreview(buildMovementDoc(printedRows[0], printedRows), 'Накладная М-11');
      } finally {
        setMovementBusy(false);
      }
    };
    const searchText = movementSearch.trim().toLocaleLowerCase('ru-RU');
    const matchingMaterials = sourceMaterials.filter(material => {
      if (selectedOnly && !selectedMaterials.some(item => movementMaterialKey(item) === movementMaterialKey(material))) return false;
      return !searchText || `${material.name} ${material.workPackage || material.work_package || ''}`.toLocaleLowerCase('ru-RU').includes(searchText);
    });
    const visibleSourceMaterials = compactRows ? matchingMaterials.slice(0, 40) : matchingMaterials;
    const normalizeSourceText = (value) => String(value || '').trim().toLocaleLowerCase('ru-RU');
    const sourceCandidatesForMaterial = (material) => (warehouseInvoices || []).flatMap((invoice) => {
      const invoiceLocation = (invoice.warehouseTarget === 'main' || invoice.warehouse_target === 'main' || invoice.location === 'Основной склад')
        ? 'Основной склад'
        : (invoice.location || invoice.project || '');
      if (invoiceLocation !== newMovement.fromLocation || invoice.status === 'Аннулирована' || invoice.receiptAccepted === false) return [];
      return identifiedInvoiceLines(invoice.items).flatMap((item) => (
        normalizeSourceText(item?.name) === normalizeSourceText(material?.name)
          && normalizeSourceText(item?.unit) === normalizeSourceText(material?.unit)
          ? [{
            key: `${invoice.id}:${item.invoiceLineIndex}`,
            invoiceId: invoice.id,
            invoiceLineIndex: item.invoiceLineIndex,
            label: `Накладная № ${invoice.number || invoice.id} · строка ${item.invoiceLineIndex + 1} · ${item.quantity} ${item.unit || ''}`,
          }]
          : []
      ));
    });
    return (
      <div>
        <div style={{marginBottom:'16px'}}>
          <h2 style={{color:C.text,margin:'0 0 4px',fontSize:compactRows?'19px':'22px'}}>Перемещение материалов</h2>
          <p style={{color:C.textSec,margin:0,fontSize:'13px'}}>Выберите склад и материалы. Перед отправкой проверьте количество и источник прихода.</p>
          <p style={{color:C.textSec,margin:'6px 0 0',fontSize:'13px'}}>Ответственный: {user?.name || 'войдите под своей учётной записью'}</p>
        </div>
        <div style={{display:'grid',gridTemplateColumns:compactRows?'minmax(0,1fr)':'minmax(0,1fr) minmax(270px,320px)',
          gridTemplateAreas:compactRows?'"route" "materials" "review"':'"route review" "materials review"',gap:'14px',marginBottom:'18px',alignItems:'start'}}>
          <section style={{...card,gridArea:'route',padding:compactRows?'16px':'20px',minWidth:0,margin:0}}>
          <h3 style={{color:C.text,fontSize:'16px',margin:'0 0 15px'}}>Маршрут</h3>
          <div style={{ display: 'grid', gridTemplateColumns: compactRows?'minmax(0,1fr)':'minmax(0,1fr) minmax(0,1fr)', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '12px', color: C.textSec, display: 'block', marginBottom: '5px' }}>
                Со склада
              </label>
              <select
                aria-label="Со склада"
                value={newMovement.fromLocation}
                onChange={e => {
                  setSelectedOnly(false);
                  setNewMovement({ ...newMovement, fromLocation: e.target.value,
                    toLocation: newMovement.toLocation === e.target.value ? '' : newMovement.toLocation,
                    selectedMaterials: [], saveError: '' });
                }}
                style={inp}
              >
                <option value="Основной склад">Основной склад</option>
                {visibleProjects.map(project => (
                  <option key={project.id} value={project.name}>{project.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ fontSize: '12px', color: C.textSec, display: 'block', marginBottom: '5px' }}>
                На объект или склад
              </label>
              <select
                aria-label="На объект или склад"
                value={newMovement.toLocation}
                onChange={e => setNewMovement({ ...newMovement, toLocation: e.target.value, saveError: '' })}
                style={inp}
              >
                <option value="">Выберите...</option>
                {newMovement.fromLocation !== 'Основной склад' && <option value="Основной склад">Основной склад</option>}
                {visibleProjects
                  .filter(project => project.name !== newMovement.fromLocation)
                  .map(project => (
                    <option key={project.id} value={project.name}>{project.name}</option>
                  ))}
              </select>
            </div>
          </div>
          {!visibleProjects.length && <div style={{marginTop:10}}><WarehouseProjectEmpty {...{companyContext, refreshData, C, btnG, warehouseProjectsStatus}} /></div>}
          </section>

          <section style={{...card,gridArea:'materials',padding:compactRows?'16px':'20px',minWidth:0,margin:0}}>
            <h3 style={{color:C.text,fontSize:'16px',margin:'0 0 14px'}}>Материалы</h3>
            <div style={{display:'flex',gap:'8px',flexWrap:'wrap',alignItems:'center',marginBottom:'12px'}}>
              <input
                type="search"
                aria-label="Поиск материала"
                placeholder="Найти материал или пакет работ"
                value={movementSearch}
                onChange={event => setMovementSearch(event.target.value)}
                style={{...inp,margin:0,minWidth:compactRows?'100%':'260px',flex:'1 1 260px'}}
              />
              <button type="button" onClick={() => setSelectedOnly(value => !value)}
                aria-pressed={selectedOnly} style={{...(selectedOnly ? btnO : btnG),whiteSpace:'nowrap'}}>
                {selectedOnly ? 'Показаны выбранные' : `Выбрано: ${selectedMaterials.length}`}
              </button>
              {compactRows && selectedMaterials.length > 0 && <button type="button"
                onClick={() => movementReviewRef.current?.scrollIntoView({behavior:'smooth',block:'start'})}
                style={{...btnG,whiteSpace:'nowrap'}}>К отправке ↓</button>}
            </div>
            {sourceMaterials.length > 0 && matchingMaterials.length === 0 && (
              <p role="status" style={{color:C.textSec,fontSize:'13px'}}>По вашему запросу материалов нет. Измените поиск или покажите все позиции.</p>
            )}
            {sourceMaterials.length === 0 && <p role="status" style={{color:C.textSec,fontSize:'13px'}}>На выбранном складе нет материалов для перемещения.</p>}
          <div style={{maxHeight:compactRows?'55vh':'540px',overflowY:'auto',paddingRight:'4px'}}>
          {visibleSourceMaterials.map(material => {
            const materialKey = movementMaterialKey(material);
            const selected = newMovement.selectedMaterials?.find(item => movementMaterialKey(item) === materialKey);
            const sourceCandidates = selected ? sourceCandidatesForMaterial(material) : [];
            return (
              <div
                key={material.id}
                style={{
                  padding: compactRows?'13px 8px':'13px 8px',
                  borderRadius: '0',
                  borderTop: '1px solid ' + C.border,
                  borderLeft: selected ? '3px solid ' + C.accent : '3px solid transparent',
                  backgroundColor: selected ? C.accentLight : 'transparent',
                  display: 'flex',
                  flexDirection: compactRows ? 'column' : 'row',
                  alignItems: 'center',
                  ...(compactRows ? {alignItems:'stretch'} : {}),
                  gap: '10px',
                }}
              >
                <label style={{display:'flex',alignItems:'flex-start',gap:'10px',minWidth:0,cursor:'pointer'}}>
                  <input
                    type="checkbox"
                    checked={!!selected}
                    onChange={e => {
                      if (e.target.checked) {
                        setNewMovement(prev => ({
                          ...prev,
                          selectedMaterials: [...(prev.selectedMaterials || []), { ...material, quantity: '', invoiceId: null, invoiceLineIndex: null }],
                        }));
                        return;
                      }
                      setNewMovement(prev => ({
                        ...prev,
                        selectedMaterials: (prev.selectedMaterials || []).filter(item => movementMaterialKey(item) !== materialKey),
                      }));
                    }}
                    style={{ width: '20px', height: '20px', accentColor: C.accent, flex:'0 0 auto', marginTop:'1px' }}
                  />
                  <span style={{ flex: 1, minWidth:0, fontSize: '13px', color: C.text, overflowWrap:'anywhere', lineHeight:'1.35' }}>
                    {material.name}
                    <small style={{ display: 'block', color: C.textSec, marginTop: '3px' }}>
                      На складе: {material.quantity} {material.unit}
                    </small>
                    {(material.workPackage || material.work_package) && (
                      <small style={{ display: 'block', color: C.textSec, marginTop: '2px' }}>
                        Пакет: {material.workPackage || material.work_package}
                      </small>
                    )}
                  </span>
                </label>
                {selected && <div style={{display:'grid',gap:'6px',width:compactRows ? '100%' : '190px',flex:'0 0 auto'}}>
                  <input
                    placeholder="Количество"
                    aria-label={`Количество: ${material.name}`}
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={selected.quantity}
                    onChange={e => setNewMovement(prev => ({
                      ...prev,
                      selectedMaterials: prev.selectedMaterials.map(item => (
                        movementMaterialKey(item) === materialKey ? { ...item, quantity: e.target.value } : item
                      )),
                    }))}
                    style={{...inp,width:'100%',boxSizing:'border-box',margin:0,padding:'9px',fontSize:'14px'}}
                  />
                  {sourceCandidates.length > 0 && <select
                    aria-label={`Источник прихода: ${material.name}`}
                    value={selected.invoiceId != null && selected.invoiceLineIndex != null ? `${selected.invoiceId}:${selected.invoiceLineIndex}` : ''}
                    onChange={e => {
                      const candidate = sourceCandidates.find(item => item.key === e.target.value);
                      setNewMovement(prev => ({
                        ...prev,
                        selectedMaterials: prev.selectedMaterials.map(item => (
                          movementMaterialKey(item) === materialKey
                            ? {...item, invoiceId:candidate?.invoiceId ?? null, invoiceLineIndex:candidate?.invoiceLineIndex ?? null}
                            : item
                        )),
                      }));
                    }}
                    style={{...inp,margin:0,padding:'5px 8px',fontSize:'11px',width:'100%',boxSizing:'border-box'}}
                  >
                    <option value="">Выберите партию прихода</option>
                    {sourceCandidates.map(candidate => <option key={candidate.key} value={candidate.key}>{candidate.label}</option>)}
                  </select>}
                  {sourceCandidates.length === 0 && <div role="status" style={{fontSize:'12px',color:C.textSec}}>
                    Накладная не найдена. Перемещение сохранится без привязки к источнику прихода.
                  </div>}
                </div>}
              </div>
            );
          })}
          </div>
          {visibleSourceMaterials.length < matchingMaterials.length && (
            <div style={{ padding: '10px 12px', color: C.textMuted, fontSize: '11px', textAlign: 'center' }}>
              Показаны первые {visibleSourceMaterials.length} из {matchingMaterials.length}. Используйте поиск, чтобы найти нужный материал.
            </div>
          )}
          </section>

          <section ref={movementReviewRef} style={{...card,gridArea:'review',padding:compactRows?'16px':'20px',minWidth:0,margin:0,
            position:compactRows?'static':'sticky',top:'12px'}}>
          <h3 style={{color:C.text,fontSize:'16px',margin:'0 0 8px'}}>К отправке</h3>
          <p style={{color:C.textSec,fontSize:'13px',margin:'0 0 10px'}}>
            {selectedMaterials.length ? `${newMovement.fromLocation} → ${newMovement.toLocation || 'выберите место назначения'} · ${selectedMaterials.length} поз.` : 'Пока ничего не выбрано. Отметьте материалы выше.'}
          </p>
          {selectedMaterials.length > 0 && <div style={{display:'grid',gap:'5px',marginBottom:'12px'}}>
            {selectedMaterials.map(item => <div key={movementMaterialKey(item)} style={{display:'flex',justifyContent:'space-between',gap:'12px',borderBottom:`1px solid ${C.border}`,padding:'5px 0',fontSize:'13px'}}>
              <span style={{color:C.text,overflowWrap:'anywhere'}}>{item.name}</span>
              <strong style={{color: Number(item.quantity) > 0 ? C.text : C.warning,whiteSpace:'nowrap'}}>
                {Number(item.quantity) > 0 ? `${item.quantity} ${item.unit}` : 'Укажите количество'}
              </strong>
            </div>)}
          </div>}
          <FormErrorNotice message={newMovement.saveError} onClose={() => setNewMovement({ ...newMovement, saveError: '' })} />
          {!newMovement.toLocation && <p role="status" style={{color:C.warning,fontSize:'12px',margin:'0 0 7px'}}>Выберите, куда переместить материалы.</p>}
          {invalidQuantityCount > 0 && <p role="status" style={{color:C.warning,fontSize:'12px',margin:'0 0 7px'}}>
            Укажите количество для {invalidQuantityCount} {invalidQuantityCount === 1 ? 'позиции' : 'позиций'}.
          </p>}
          <input
            aria-label="Примечание к перемещению"
            placeholder="Примечание к перемещению (необязательно)"
            value={newMovement.notes}
            onChange={e => setNewMovement({ ...newMovement, notes: e.target.value, saveError: '' })}
            style={{ ...inp, marginTop: '10px' }}
          />
          <div style={{alignItems:'center', display: 'flex', gap: '8px', marginTop: '10px', flexWrap:'wrap' }}>
            <button disabled={!canSubmitMovement} onClick={() => submitMovement(false)}
              style={{...btnO,flex:'1 1 100%',justifyContent:'center',opacity:canSubmitMovement?1:0.55}}>
              {movementBusy ? 'Перемещаем…' : selectedMaterials.length ? `Переместить ${selectedMaterials.length} ${positionWord}` : 'Переместить материалы'}
            </button>
            <button
              onClick={() => submitMovement(true)}
              disabled={!canSubmitMovement}
              style={{...btnG,flex:'1 1 100%',justifyContent:'center'}}
            >
              <Check size={14} />
              Переместить и распечатать
            </button>
          </div>
          {movementPrintError && <p role="alert" style={{color:C.warning,fontSize:'12px',margin:'8px 0 0'}}>{movementPrintError}</p>}
          </section>
        </div>

        <h3 style={{ color: C.text, marginBottom: '10px', fontSize: '14px', fontWeight: '700' }}>
          История перемещений
        </h3>
        <p style={{ color: C.textSec, fontSize: '12px' }}>
          Внутреннее перемещение не создаёт новый долг поставщику и не меняет срок оплаты исходной поставки.
          История перемещений не равна текущему остатку на объекте.
        </p>
        {compactRows ? (
          <div style={{display:'grid',gap:'10px'}}>
            {warehouseMovements.slice(0, 20).map((movement, index) => (
              <div key={index} style={{padding:'12px',borderRadius:'12px',backgroundColor:C.bgWhite,border:'1.5px solid '+C.border,display:'grid',gap:'8px'}}>
                <b style={{color:C.text,fontSize:'13px',lineHeight:'1.35',overflowWrap:'anywhere'}}>{movement.materialName}</b>
                <WarehouseMovementSource movement={movement} invoices={warehouseInvoices} C={C} />
                <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',fontSize:'12px',color:C.textSec}}>
                  <span style={{overflowWrap:'anywhere'}}><b style={{color:C.text}}>Откуда:</b> {movement.fromLocation || '—'}</span>
                  <span style={{overflowWrap:'anywhere'}}><b style={{color:C.text}}>Куда:</b> {movement.toLocation || '—'}</span>
                  <span><b style={{color:C.text}}>Кол-во:</b> {movement.quantity} {movement.unit}</span>
                  <span><b style={{color:C.text}}>Дата:</b> {warehouseStamp(movement,zone)}</span>
                  <span style={{gridColumn:'1 / -1'}}><b style={{color:C.text}}>Ответственный:</b> {movement.createdBy || '—'}</span>
                </div>
                {movement.documentSnapshot && <button type="button" onClick={() => printSavedMovement(movement)} style={btnG}>Открыть М-11</button>}
              </div>
            ))}
          </div>
        ) : (
        <table style={tbl}>
          <thead>
            <tr>
              <th style={tblH}>Материал</th>
              <th style={tblH}>Откуда</th>
              <th style={tblH}>Куда</th>
              <th style={tblH}>Кол-во</th>
              <th style={tblH}>Дата</th>
              <th style={tblH}>Ответственный</th>
              <th style={tblH}>Документ</th>
            </tr>
          </thead>
          <tbody>
            {warehouseMovements.slice(0, 20).map((movement, index) => (
              <tr key={index}>
                <td style={tblC}>{movement.materialName}
                  <WarehouseMovementSource movement={movement} invoices={warehouseInvoices} C={C} />
                </td>
                <td style={tblC}>{movement.fromLocation}</td>
                <td style={tblC}>{movement.toLocation}</td>
                <td style={tblC}>{movement.quantity + ' ' + movement.unit}</td>
                <td style={tblC}>{warehouseStamp(movement,zone)}</td>
                <td style={tblC}>{movement.createdBy || '—'}</td>
                <td style={{...tblC,fontSize:'10px',color:movement.documentSnapshot?C.textMuted:C.warning}}>
                  {movement.documentSnapshot
                    ? <button type="button" onClick={() => printSavedMovement(movement)} style={btnG}>Открыть М-11</button>
                    : 'Историческая запись'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>
    );
  }

  if (warehouseTab === 'tools') {
    return (
      <div>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '15px', flexWrap: 'wrap' }}>
          {['list', 'history'].map(tab => (
            <button
              key={tab}
              onClick={() => setToolsTab(tab)}
              style={{ ...(toolsTab === tab ? btnO : btnG), fontSize: '12px', padding: '6px 14px' }}
            >
              {{ list: 'Список', history: 'История' }[tab]}
            </button>
          ))}
          <button
            onClick={() => {
              setShowForm(!showForm);
              setEditingItem(null);
              setNewTool(createToolForm());
            }}
            style={btnO}
          >
            <Plus size={14} />
            Добавить
          </button>
        </div>

        {showForm && (
          <div onChange={() => setNewTool(prev => (prev?.saveError ? { ...prev, saveError: '' } : prev))} style={{ ...card, padding: '20px', marginBottom: '15px' }}>
            <FormErrorNotice message={newTool?.saveError} onClose={() => setNewTool({ ...newTool, saveError: '' })} />
            <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <input
                placeholder="Название *"
                value={newTool.name}
                onChange={e => setNewTool({ ...newTool, name: e.target.value })}
                style={{ ...inp, marginBottom: 0 }}
              />
              <input
                placeholder="Инв. №"
                value={newTool.inventoryNumber}
                onChange={e => setNewTool({ ...newTool, inventoryNumber: e.target.value })}
                style={{ ...inp, marginBottom: 0 }}
              />
              {user?.role !== 'кладовщик' && <><input
                placeholder="Стоимость (₽)"
                type="number"
                step="any"
                inputMode="decimal"
                value={newTool.cost}
                onChange={e => setNewTool({ ...newTool, cost: e.target.value })}
                style={{ ...inp, marginBottom: 0 }}
              /></>}
              <select
                value={newTool.status}
                onChange={e => setNewTool({ ...newTool, status: e.target.value })}
                style={{ ...inp, marginBottom: 0 }}
              >
                {TOOL_STATUSES.map(status => <option key={status}>{status}</option>)}
              </select>
              <textarea
                placeholder="Примечание"
                value={newTool.notes}
                onChange={e => setNewTool({ ...newTool, notes: e.target.value })}
                style={{ ...inp, marginBottom: 0, gridColumn: 'span 2', height: '60px', resize: 'vertical' }}
              />
            </div>
            <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px', marginTop: '12px' }}>
              <SubmitButton onClick={saveTool} style={btnO}>
                <Check size={14} />
                {editingItem ? 'Сохранить' : 'Добавить'}
              </SubmitButton>
              <button onClick={() => { setShowForm(false); setEditingItem(null); }} style={btnG}>
                <X size={14} />
                Отмена
              </button>
            </div>
          </div>
        )}

        {toolsTab === 'list' && !tools.length && <p>Инструментов пока нет</p>}
        {toolsTab === 'list' && (
          <table style={tbl}>
            <thead>
              <tr>
                <th style={tblH}>Инструмент</th>
                <th style={tblH}>Инв. №</th>
                <th style={tblH}>Статус</th>
                <th style={tblH}>У кого</th>
                {user?.role !== 'кладовщик' && <><th style={tblH}>Стоимость</th></>}
                <th style={tblH}></th>
              </tr>
            </thead>
            <tbody>
              {tools.map(tool => (
                <tr key={tool.id}>
                  <td style={tblC}>
                    <b style={{ fontSize: '13px' }}>{tool.name}</b>
                    {tool.notes && <p style={{ color: C.textMuted, margin: '1px 0', fontSize: '11px' }}>{tool.notes}</p>}
                  </td>
                  <td style={tblC}>{tool.inventoryNumber || '—'}</td>
                  <td style={tblC}>
                    <span style={badge(
                      tool.status === 'На складе' ? C.success : tool.status.includes('У мастера') ? C.accent : tool.status === 'На ремонте' ? C.warning : C.danger,
                      tool.status === 'На складе' ? C.successLight : tool.status.includes('У мастера') ? C.accentLight : tool.status === 'На ремонте' ? C.warningLight : C.dangerLight,
                      tool.status === 'На складе' ? C.successBorder : tool.status.includes('У мастера') ? C.accentBorder : tool.status === 'На ремонте' ? C.warningBorder : C.dangerBorder
                    )}>
                      {tool.status}
                    </span>
                  </td>
                  <td style={tblC}>{tool.masterName ? tool.masterName + (tool.project ? ' (' + tool.project + ')' : '') : '—'}</td>
                  {user?.role !== 'кладовщик' && <><td style={tblC}>
                    {tool.cost ? formatRub(tool.cost) : '—'}
                    {tool.issueType === 'В счёт зарплаты' && (
                      <span style={{ ...badge(C.danger, C.dangerLight, C.dangerBorder), marginLeft: '4px', fontSize: '10px' }}>
                        Удержание — по распределению бухгалтера
                      </span>
                    )}
                  </td></>}
                  <td style={tblC}>
                    <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
                      {tool.status === 'На складе' && isProrab() && (
                        <button onClick={() => setShowIssueToolModal(tool)} style={{ ...btnO, padding: '4px 8px', fontSize: '11px' }}>
                          Выдать
                        </button>
                      )}
                      {tool.status.includes('У мастера') && isProrab() && (
                        <button onClick={() => setShowReturnToolModal(tool)} style={{ ...btnGr, padding: '4px 8px', fontSize: '11px' }}>
                          Вернуть
                        </button>
                      )}
                      <button aria-label="Редактировать" title="Редактировать"
                        onClick={() => {
                          setEditingItem(tool);
                          setNewTool({ ...tool, cost: String(tool.cost) });
                          setShowForm(true);
                        }}
                        style={{ ...btnG, padding: '4px 8px' }}
                      >
                        <Edit2 size={11} />
                      </button>
                      <button aria-label="Удалить инструмент" title="Удалить инструмент" onClick={() => deleteTool(tool.id)} style={{ ...btnR, padding: '4px 8px' }}>
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {toolsTab === 'history' && (
          <table style={tbl}>
            <thead>
              <tr>
                <th style={tblH}>Инструмент</th>
                <th style={tblH}>Действие</th>
                <th style={tblH}>Мастер</th>
                <th style={tblH}>Объект</th>
                <th style={tblH}>Состояние</th>
                <th style={tblH}>Дата</th>
              </tr>
            </thead>
            <tbody>
              {toolHistory.map((row, index) => (
                <tr key={index}>
                  <td style={tblC}>{row.toolName}</td>
                  <td style={tblC}>
                    <span style={badge(
                      row.action === 'Выдача' ? C.accent : C.success,
                      row.action === 'Выдача' ? C.accentLight : C.successLight,
                      row.action === 'Выдача' ? C.accentBorder : C.successBorder
                    )}>
                      {row.action}
                    </span>
                  </td>
                  <td style={tblC}>{row.masterName}</td>
                  <td style={tblC}>{row.project}</td>
                  <td style={tblC}>{row.condition}</td>
                  <td style={tblC}>{row.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }

  if (warehouseTab === 'inventory') {
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: '15px' }}>
          <b style={{ color: C.text, fontSize: '15px', fontWeight: '700' }}>Инвентаризация</b>
          <button onClick={() => setShowForm(!showForm)} style={btnO}>
            <Plus size={14} />
            Новая
          </button>
        </div>

        {showForm && (
          <div style={{ ...card, padding: '20px', marginBottom: '15px' }}>
            <div className="grid-2-mobile-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <select
                value={newInventory.project}
                onChange={e => setNewInventory({ ...newInventory, project: e.target.value })}
                style={{ ...inp, marginBottom: 0 }}
              >
                <option value="">Выберите объект</option>
                {projects.map(project => <option key={project.id} value={project.name}>{project.name}</option>)}
              </select>
              <label className="form-date"><span>Дата · дд.мм.гггг</span>
              <input
                type="date"
                lang="ru"
                title="Дата · дд.мм.гггг"
                aria-label="Дата инвентаризации"
                value={newInventory.date}
                onChange={e => setNewInventory({ ...newInventory, date: e.target.value })}
                style={{ ...inp, marginBottom: 0 }}
              />
              </label>
            </div>
            <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px', marginTop: '12px' }}>
              <button
                onClick={async () => {
                  if (!newInventory.project || !newInventory.date) return setInventoryError('Выберите объект и дату');
                  setInventoryError('');
                  setInventoryBusy(true);
                  try {
                    const res = await fetch(API + '/inventory', {
                      method:'POST',headers:{'Content-Type':'application/json'},
                      body:JSON.stringify({...newInventory, createdBy:user.name}),
                    });
                    const inv = await res.json().catch(()=>null);
                    if (!res.ok || !inv?.id || !inv.project) {
                      setInventoryError(typeof inv?.detail==='string' ? inv.detail : 'Не удалось создать инвентаризацию');
                      return;
                    }
                    setSelectedInventory(inv);
                    setShowForm(false);
                    await refreshData();
                  } catch (_) {
                    setInventoryError('Проверьте соединение и обновите список инвентаризаций');
                  } finally {
                    setInventoryBusy(false);
                  }
                }}
                disabled={inventoryBusy}
                style={btnO}
              >
                <Check size={14} />
                Создать
              </button>
              <button onClick={() => setShowForm(false)} style={btnG}>
                <X size={14} />
                Отмена
              </button>
            </div>
          </div>
        )}

        {inventoryError && <p role="alert">{inventoryError}</p>}
        {inventoryWrites > 0 && <p role="status">Сохраняем пересчёт перед печатью…</p>}
        {selectedInventory?.id && selectedInventory.project && (
          <div style={{ ...card, padding: '20px', marginBottom: '15px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: '15px' }}>
              <b style={{ color: C.text }}>{'Инвентаризация: ' + selectedInventory.project}</b>
              <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
                <button
                  onClick={async () => {
                    const items = await fetch(API + '/inventory/' + selectedInventory.id + '/items').then(r => r.json());
                    showPreview(buildInventoryDoc(selectedInventory, items), 'Акт инвентаризации');
                  }}
                  style={btnB}
                >
                  <Eye size={14} />
                  Акт
                </button>
                <InventoryFormButtons API={API} companyContext={companyContext} inventoryId={selectedInventory.id}
                  legacy={selectedInventory} disabled={inventoryWrites > 0} showPreview={showPreview} style={btnB} />
                <button onClick={() => setSelectedInventory(null)} style={btnG}>
                  <X size={14} />
                  Закрыть
                </button>
              </div>
            </div>
            <p style={{ color: C.textSec, fontSize: '13px', marginBottom: '15px' }}>Введите фактические остатки:</p>
            {materials
              .filter(material => material.project === selectedInventory.project)
              .map(material => (
                <div className="grid-3-mobile-1"
                  key={material.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '3fr 1fr 1fr',
                    gap: '8px',
                    alignItems: 'center',
                    marginBottom: '8px',
                    padding: '10px',
                    backgroundColor: C.bg,
                    borderRadius: '8px',
                    border: '1.5px solid ' + C.border,
                  }}
                >
                  <span style={{ fontSize: '13px', color: C.text }}>{material.name}</span>
                  <span style={{ fontSize: '12px', color: C.textSec }}>{'По учёту: ' + material.quantity + ' ' + material.unit}</span>
                  <input
                    placeholder="Факт"
                    type="number"
                    step="any"
                    inputMode="decimal"
                    defaultValue={material.quantity}
                    onBlur={async e => {
                      if (e.target.value === '') return;
                      const actual = Number(e.target.value);
                      setInventoryWrites(count => count + 1);
                      try {
                        await checkedWrite(API + '/inventory/' + selectedInventory.id + '/items', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            materialName: material.name,
                            unit: material.unit,
                            expected: material.quantity,
                            actual,
                            difference: actual - material.quantity,
                            price: material.price,
                          }),
                        });
                      } finally {
                        setInventoryWrites(count => count - 1);
                      }
                    }}
                    style={{ ...inp, marginBottom: 0, fontSize: '12px' }}
                  />
                </div>
              ))}
          </div>
        )}

        {inventory.map(inv => (
          <div
            key={inv.id}
            style={{ ...card, padding: '14px', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
          >
            <div>
              <b style={{ color: C.text, fontSize: '13px' }}>{'Инвентаризация: ' + inv.project}</b>
              <p style={{ color: C.textSec, margin: '2px 0', fontSize: '12px' }}>{formatRuDate(inv.date)}</p>
            </div>
            <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
              <InventoryFormButtons API={API} companyContext={companyContext} inventoryId={inv.id}
                legacy={inv} disabled={inventoryWrites > 0} showPreview={showPreview} style={btnB} />
              <button onClick={() => setSelectedInventory(inv)} style={btnG}>
                <Edit2 size={13} />
                Открыть
              </button>
              <button
                onClick={async () => {
                  const items = await fetch(API + '/inventory/' + inv.id + '/items').then(r => r.json());
                  showPreview(buildInventoryDoc(inv, items), 'Акт инвентаризации');
                }}
                style={btnB}
              >
                <Eye size={13} />
                Акт
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  return null;
}
