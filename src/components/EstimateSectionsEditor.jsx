import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { C, btnB, btnG, btnO, btnR, card, inp, tbl, tblC, tblH } from '../constants/uiTheme';
import { UNITS } from '../constants/catalogs';
import { denormalizeMeasure, fmtMeasure, normalizeMeasure, toNum } from '../utils/measureUtils';
import {
  estimateImportLineMeta,
  estimateItemLooksResourceAdjustment,
  estimateItemInternalTotal,
  estimateItemInternalUnitPrice,
  estimateItemTotal,
  estimateItemTypeMeta,
  estimateIssueDomId,
  estimateMeasurementBasisMeta,
  estimateMeasurementBasisOf,
  isEstimateWorkItem,
  normalizeEstimateItemType,
  normalizeEstimateWorkingItem,
} from '../utils/estimateUtils';
import { canSeeEstimateContractMoney, canSeeEstimateInternalMoney } from '../features/estimates/estimateAccess';
import EstimateSectionHeader from './EstimateSectionHeader';
import EstimateItemGroupHeader from './EstimateItemGroupHeader';
import EstimateItemGroupEmpty from './EstimateItemGroupEmpty';
import { formatRub } from '../utils/formatMoney';

const estimateQtyFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const formatEstimateInput = (value) => {
  if (value === '' || value == null) return '';
  const number = Number(String(value).replace(/\s+/g, '').replace(',', '.'));
  if (!Number.isFinite(number)) return String(value);
  return estimateQtyFormat.format(number).replace(/[\u00a0\u202f]/g, ' ');
};
const estimateNumberPattern = /^\d[\d\s]*(?:[.,]\d*)?$/;

export function EstimateNumber({value, onChange, onBlur, positive=false, formatDisplay=false, ...props}) {
  const [draft, setDraft] = React.useState(null);
  const current = draft ?? (formatDisplay ? formatEstimateInput(value) : String(value ?? ''));
  const compact = String(current).replace(/\s+/g, '');
  const valid = /^\d+(?:[.,]\d*)?$/.test(compact) && (!positive || toNum(compact)>0);
  return <input {...props} inputMode="decimal" value={current} aria-invalid={draft != null && !valid}
    onChange={event=>{
      const raw = event.target.value;
      if (raw !== '' && !estimateNumberPattern.test(raw) && !/^\d*(?:[.,]\d*)?$/.test(raw.replace(/\s+/g, ''))) return;
      setDraft(raw);
      const normalized = raw.replace(/\s+/g, '').replace(',', '.');
      if (!positive || toNum(normalized)>0) onChange(normalized);
    }}
    onBlur={()=>{setDraft(null); if (valid) onBlur();}}/>;
}

export default function EstimateSectionsEditor({
  selectedEstimate,
  showEstimateIssuesOnly,
  mobileExpandedRenderLists,
  setMobileExpandedRenderLists,
  isMobile,
  estimateQualityRows,
  setSelectedEstimate,
  setEstimatesList,
  persistEstimate,
  canDeleteEstimateRows = true,
  progressOnly = false,
  userRole,
  newEstimateItem,
  setNewEstimateItem,
  estimateIssueFocusKey,
}) {
  const showMoney = canSeeEstimateContractMoney(userRole);
  const showInternal = canSeeEstimateInternalMoney(userRole);
  const latestEstimateRef = React.useRef(selectedEstimate);
  latestEstimateRef.current = selectedEstimate;
  const persistLatestEstimate = () => {
    if (latestEstimateRef.current) persistEstimate(latestEstimateRef.current);
  };
  const allSections = (selectedEstimate.sections || []).map((section, si) => ({section, si}));
  const sectionListKey = ['estimate-sections', selectedEstimate.id, 'all'].join(':');
  const sectionLimit = isMobile ? 5 : 8;
  React.useEffect(()=>{
    if(!estimateIssueFocusKey) return;
    const row=document.getElementById(estimateIssueFocusKey);
    row?.focus();
    row?.scrollIntoView?.({block:'center'});
  },[estimateIssueFocusKey,selectedEstimate.id]);
  const limitSections = !estimateIssueFocusKey && !showEstimateIssuesOnly && !mobileExpandedRenderLists[sectionListKey];
  const visibleSections = limitSections ? allSections.slice(0, sectionLimit) : allSections;
  const hiddenSections = allSections.length - visibleSections.length;

  return (
    <>
      {visibleSections.map(({section, si}) => {
        const itemKind = it => normalizeEstimateItemType(it, section.name);
        const sumOf = it => estimateItemTotal(it);
        const allItems = section.items || [];
        const issueKeySet = showEstimateIssuesOnly ? new Set(estimateQualityRows(selectedEstimate).map(r => String(r.sectionIdx) + '|' + String(r.itemIdx))) : null;
        const typedItems = allItems
          .map((i, idx) => {
            const normalized = normalizeEstimateWorkingItem(i, section.name);
            return {...normalized, _idx: idx, _type: itemKind(normalized)};
          })
          .filter(i => !showEstimateIssuesOnly || issueKeySet.has(String(si) + '|' + String(i._idx)));
        if (showEstimateIssuesOnly && typedItems.length === 0) return null;

        const works = typedItems.filter(i => i._type === 'work');
        const mats = typedItems.filter(i => i._type === 'material' && !estimateItemLooksResourceAdjustment(i, section.name));
        const adjustments = typedItems.filter(i => i._type === 'adjustment' || estimateItemLooksResourceAdjustment(i, section.name));
        const others = typedItems.filter(i => !['work', 'material', 'adjustment'].includes(i._type));
        const total = allItems.reduce((s, i) => s + sumOf(i), 0);
        const totalW = works.reduce((s, i) => s + sumOf(i), 0);
        const totalM = mats.reduce((s, i) => s + sumOf(i), 0);
        const totalAdjustment = adjustments.reduce((s, i) => s + sumOf(i), 0);
        const totalOther = others.reduce((s, i) => s + sumOf(i), 0);
        const internalTotal = allItems.reduce((s, i) => s + estimateItemInternalTotal(i), 0);
        const internalTotalW = works.reduce((s, i) => s + estimateItemInternalTotal(i), 0);
        const internalTotalM = mats.reduce((s, i) => s + estimateItemInternalTotal(i), 0);
        const internalTotalAdjustment = adjustments.reduce((s, i) => s + estimateItemInternalTotal(i), 0);
        const internalTotalOther = others.reduce((s, i) => s + estimateItemInternalTotal(i), 0);

        const removeAt = idx => {
          const sections = (selectedEstimate.sections || []).map((s, sidx) => sidx === si ? {...s, items: (s.items || []).filter((_, i) => i !== idx)} : s);
          const updated = {...selectedEstimate, sections};
          setSelectedEstimate(updated);
          setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
          persistEstimate(updated);
        };

        const updateItemPatch = (idx, patch, saveNow = false) => {
          const baseEstimate = latestEstimateRef.current || selectedEstimate;
          const fields = Object.keys(patch || {});
          const changesAmount = fields.some(f => ['quantity', 'priceWork', 'priceMaterial'].includes(f));
          const sections = (baseEstimate.sections || []).map((s, sidx) => sidx === si ? {
            ...s,
            items: (s.items || []).map((it, i) => {
              if (i !== idx) return it;
              const keepImported = it.isImported && changesAmount;
              const next = {...it, ...patch, isImported: keepImported ? true : it.isImported};
              if (next.isImported && changesAmount) {
                const kind = normalizeEstimateItemType(next, s.name);
                const qty = toNum(next.quantity);
                if (kind === 'work' && (fields.includes('quantity') || fields.includes('priceWork'))) {
                  const total = qty * toNum(next.priceWork);
                  next.totalWork = total;
                  next.totalMaterial = 0;
                  next.total = total;
                  next.lineTotal = total;
                  next.currentTotal = total;
                  next.lineTotalSource = 'manual_unit_price';
                } else if (['material', 'equipment', 'transport'].includes(kind) && (fields.includes('quantity') || fields.includes('priceMaterial'))) {
                  const total = qty * toNum(next.priceMaterial);
                  next.totalMaterial = total;
                  next.totalWork = 0;
                  next.total = total;
                  next.lineTotal = total;
                  next.currentTotal = total;
                  next.lineTotalSource = 'manual_unit_price';
                }
              }
              return next;
            })
          } : s);
          const updated = {...baseEstimate, sections};
          latestEstimateRef.current = updated;
          setSelectedEstimate(updated);
          setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
          if (saveNow) persistEstimate(updated);
          return updated;
        };

        const updateItem = (idx, field, val, saveNow = false) => updateItemPatch(idx, {[field]: val}, saveNow);
        const persist = persistLatestEstimate;
        const inpCell = {padding: '3px 5px', border: '1px solid ' + C.border, borderRadius: '5px', fontSize: '11px', width: '100%', minWidth: 0, minHeight: '26px', backgroundColor: C.bgWhite, color: C.text, outline: 'none'};
        const estimateTbl = {...tbl, minWidth: showInternal ? (isMobile ? '1060px' : '1110px') : (isMobile ? '880px' : '928px'), tableLayout: 'fixed'};
        const estimateTblH = {...tblH, padding: '4px 5px', fontSize: '10px', lineHeight: 1.1, whiteSpace: 'nowrap'};
        const estimateTblC = {...tblC, padding: '3px 5px', fontSize: '11px', lineHeight: 1.15, verticalAlign: 'middle'};
        const stickySumStyle = {position: 'sticky', right: 'calc(38px + var(--safe-right))', zIndex: 2, boxShadow: '-8px 0 10px -10px ' + C.textMuted};
        const stickyDeleteStyle = {position: 'sticky', right: 'var(--safe-right)', zIndex: 2};
        const markSectionBasis = () => {
          const sections = (selectedEstimate.sections || []).map((s, sidx) => sidx === si ? {...s, items: (s.items || []).map(it => isEstimateWorkItem(it, s.name) ? {...it, measurementBasis: estimateMeasurementBasisOf(it, s.name)} : it)} : s);
          const updated = {...selectedEstimate, sections};
          setSelectedEstimate(updated);
          setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
          persistEstimate(updated);
        };

        const renderGroup = (title, emoji, list, groupTotal, accent, groupInternalTotal) => {
          const mobileGroupLimit = showEstimateIssuesOnly ? (isMobile ? 80 : 180) : (isMobile ? 35 : 90);
          const listKey = ['estimate', selectedEstimate.id, si, title].join(':');
          const mobileListState = mobileExpandedRenderLists[listKey];
          const mobileVisibleLimit = mobileListState === true ? list.length : Number(mobileListState || mobileGroupLimit);
          const targetIndex=estimateIssueFocusKey ? list.findIndex(item=>estimateIssueDomId(selectedEstimate.id,si,item._idx)===estimateIssueFocusKey) : -1;
          const groupRows = list.slice(0, Math.max(mobileVisibleLimit,targetIndex+1));
          const hiddenRows = list.length - groupRows.length;
          return (
            <div style={{marginBottom: '10px'}}>
              <EstimateItemGroupHeader title={title} emoji={emoji} count={list.length} total={showMoney ? groupTotal : null} internalTotal={showInternal ? groupInternalTotal : null} accent={accent} />
              {list.length > 0 ? (
                <div style={{overflowX: 'auto', paddingBottom: '2px'}}>
                  <table style={estimateTbl}>
                    <thead>
                      <tr>
                        <th style={{...estimateTblH, width: '300px'}}>Наименование</th>
                        <th style={{...estimateTblH, width: '78px'}}>Тип</th>
                        <th style={{...estimateTblH, width: '90px'}}>Обмер</th>
                        <th style={{...estimateTblH, width: '44px'}}>Ед.</th>
                        <th style={{...estimateTblH, width: '68px'}}>План</th>
                        <th style={{...estimateTblH, width: '68px'}}>Сделано</th>
                        <th style={{...estimateTblH, width: '68px'}}>Ост.</th>
                        {showMoney && <th style={{...estimateTblH, width: '86px'}}>Цена</th>}
                        {showMoney && <th style={{...estimateTblH, width: '96px', ...(showInternal ? {} : stickySumStyle), top: 0, zIndex: 3, backgroundColor: C.bg}}>Сумма</th>}
                        {showInternal && <th style={{...estimateTblH, width: '86px'}}>Цена внутр.</th>}
                        {showInternal && <th style={{...estimateTblH, width: '96px', ...stickySumStyle, top: 0, zIndex: 3, backgroundColor: C.bg}}>Сумма внутр.</th>}
                        {canDeleteEstimateRows && <th style={{...estimateTblH, width: '30px', ...stickyDeleteStyle, top: 0, zIndex: 4, backgroundColor: C.bg}}></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {groupRows.map(item => {
                        const kind = item._type || itemKind(item);
                        const meta = estimateItemTypeMeta(kind);
                        const isWork = kind === 'work';
                        const basis = estimateMeasurementBasisOf(item, section.name);
                        const basisMeta = estimateMeasurementBasisMeta(isWork ? basis : 'manual');
                        const priceField = isWork ? 'priceWork' : 'priceMaterial';
                        const qty = Number(item.quantity) || 0;
                        const done = isWork ? Number(item.doneQuantity) || 0 : 0;
                        const remain = Math.max(0, qty - done);
                        const qtyNorm = normalizeMeasure(qty, item.unit);
                        const rowDomId = estimateIssueDomId(selectedEstimate.id, si, item._idx);
                        const isIssueFocused = estimateIssueFocusKey === rowDomId;
                        const rowStickyBg = isIssueFocused ? C.warningLight : C.bgWhite;
                        const importedLineTotal = estimateItemTotal(item);
                        const importedUnitPrice = qty > 0 ? importedLineTotal / qty : 0;
                        const importMeta = estimateImportLineMeta(item, qtyNorm);
                        const autoPill = (icon, label, muted = false) => (
                          <div style={{...inpCell, display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '700', color: muted ? C.textMuted : C.text, backgroundColor: C.bg}}>
                            {icon && <span>{icon}</span>}
                            <span style={{overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{label}</span>
                          </div>
                        );
                        return (
                          <tr key={item.id || item._idx} tabIndex={-1} id={rowDomId} data-estitem={item.id || item.name || item._idx} style={isIssueFocused ? {outline: '2px solid ' + C.warning, backgroundColor: C.warningLight} : undefined}>
                            <td style={estimateTblC}>
                              <div style={{display: 'flex', alignItems: 'center', gap: '3px'}}>
                                {isWork && !progressOnly ? (
                                  <button onClick={() => updateItem(item._idx, 'hiddenWork', !item.hiddenWork, true)} title={item.hiddenWork ? 'По этой работе будет подготовлен АОСР' : 'АОСР не требуется'} style={{border: 'none', background: 'none', cursor: 'pointer', padding: '0 1px', fontSize: '12px', opacity: item.hiddenWork ? 1 : 0.3}}>{item.hiddenWork ? '🔒' : '🔓'}</button>
                                ) : (
                                  <span title={meta.label} style={{fontSize: '12px', width: '16px', textAlign: 'center'}}>{meta.icon}</span>
                                )}
                                <input disabled={progressOnly} value={item.name || ''} onChange={e => updateItem(item._idx, 'name', e.target.value)} onBlur={persist} style={inpCell} />
                              </div>
                            </td>
                            <td style={estimateTblC}>{autoPill(meta.icon, meta.label)}</td>
                            <td style={estimateTblC}>{autoPill(basisMeta.icon, isWork ? basisMeta.label : '—', !isWork)}</td>
                            <td style={estimateTblC}>{item.isImported ? autoPill('', qtyNorm.unit || item.unit || 'шт') : (
                              <select disabled={progressOnly} aria-label={`Единица: ${item.name || 'позиция'}`} value={item.unit || 'шт'} onChange={e => updateItem(item._idx, 'unit', e.target.value, true)} style={inpCell}>
                                {!UNITS.includes(item.unit) && item.unit ? <option value={item.unit}>{item.unit}</option> : null}
                                {UNITS.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                              </select>
                            )}</td>
                            <td style={estimateTblC}><EstimateNumber positive formatDisplay disabled={progressOnly} aria-label={`План: ${item.name || 'позиция'}`} value={qtyNorm.qty || ''} onChange={value => updateItem(item._idx, 'quantity', denormalizeMeasure(value, item.unit, item.quantity))} onBlur={persist} style={inpCell} /></td>
                            <td style={estimateTblC}>
                              {progressOnly && isWork ? <>
                                <input aria-label={'Сделано: ' + item.name} type="number" min="0" max={qty} step="any"
                                  value={item.doneQuantity ?? ''} onChange={e => updateItem(item._idx, 'doneQuantity', e.target.value)}
                                  onBlur={persist} style={inpCell}/>
                                <input aria-label={'Комментарий: ' + item.name} placeholder="Комментарий"
                                  value={item.comment || ''} onChange={e => updateItem(item._idx, 'comment', e.target.value)}
                                  onBlur={persist} style={inpCell}/>
                              </> : <span
                                aria-label={`Выполнено: ${item.name || 'работа'}`}
                                title="Факт формируется из подтвержденного ЖПР"
                                style={{display: 'block', color: done > 0 ? C.success : C.textMuted, fontWeight: '700'}}
                              >
                                {isWork && done > 0 ? fmtMeasure(done, item.unit) : '—'}
                              </span>}
                            </td>
                            <td style={{...estimateTblC, color: isWork ? (qty > 0 && remain === 0 ? C.success : remain > 0 ? C.warning : C.textMuted) : C.textMuted, fontWeight: '600'}}>{isWork && qty > 0 ? fmtMeasure(remain, item.unit) : '—'}</td>
                            {showMoney && <td style={estimateTblC}>{item.isImported ? <div title={importMeta || ''} style={{...inpCell, backgroundColor: C.bg, whiteSpace: 'normal', lineHeight: 1.15}}><b style={{color: C.success}}>{formatRub(importedLineTotal)}</b><div style={{color: C.textMuted, fontSize: '9px', marginTop: '1px'}}>≈ {importedUnitPrice ? formatRub(importedUnitPrice) : formatRub(0)}/{qtyNorm.unit || item.unit || 'ед.'}</div></div> : <EstimateNumber disabled={progressOnly} title="Договорная цена за единицу" aria-label={`Договорная цена: ${item.name || 'позиция'}`} value={item[priceField] || ''} onChange={value => updateItem(item._idx, priceField, value)} onBlur={persist} style={inpCell} />}</td>}
                            {showMoney && <td style={{...estimateTblC, ...(showInternal ? {} : stickySumStyle), backgroundColor: rowStickyBg, fontWeight: '700', color: C.success, whiteSpace: 'nowrap', fontSize: '12px'}}>{formatRub(sumOf(item))}</td>}
                            {showInternal && <td style={estimateTblC}>{isWork && !progressOnly ? <EstimateNumber title="Внутренняя цена исполнителя" aria-label={`Внутренняя цена: ${item.name || 'позиция'}`} value={item.executionPricePerUnit || estimateItemInternalUnitPrice(item) || ''} onChange={value => updateItem(item._idx, 'executionPricePerUnit', value)} onBlur={persist} style={inpCell} /> : <span>{estimateItemInternalUnitPrice(item) ? formatRub(estimateItemInternalUnitPrice(item)) : '—'}</span>}</td>}
                            {showInternal && <td style={{...estimateTblC, ...stickySumStyle, backgroundColor: rowStickyBg, fontWeight: '700', color: C.text, whiteSpace: 'nowrap', fontSize: '12px'}}>{formatRub(estimateItemInternalTotal(item))}</td>}
                            {canDeleteEstimateRows && <td style={{...estimateTblC, ...stickyDeleteStyle, backgroundColor: rowStickyBg}}><button  title={`Удалить строку: ${item.name || 'позиция'}`} aria-label={`Удалить строку: ${item.name || 'позиция'}`} onClick={() => removeAt(item._idx)} style={{...btnR, padding: '3px 6px'}}><Trash2 size={11} /></button></td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EstimateItemGroupEmpty C={C} />
              )}
              {hiddenRows > 0 && <button type="button" onClick={() => setMobileExpandedRenderLists(prev => ({...prev, [listKey]: Math.min(list.length, mobileVisibleLimit + mobileGroupLimit)}))} style={{...btnB, width: '100%', justifyContent: 'center', marginTop: '8px', fontSize: '12px'}}>Показать ещё {Math.min(hiddenRows, mobileGroupLimit)} строк</button>}
            </div>
          );
        };

        return (
          <div key={section.id ?? "section-"+si} style={{...card, marginBottom: '12px'}}>
            <EstimateSectionHeader C={C} btnG={btnG} sectionName={section.name || 'Раздел '+(si+1)} total={showMoney ? total : null} internalTotal={showInternal ? internalTotal : null} onMarkSectionBasis={progressOnly ? null : markSectionBasis} />
            <div style={{padding: '12px 16px'}}>
              {renderGroup('Работы', '🔨', works, totalW, C.accent, internalTotalW)}
              {renderGroup('Материалы', '📦', mats, totalM, C.info, internalTotalM)}
              {adjustments.length > 0 && renderGroup('Корректировки / исключения', '↕️', adjustments, totalAdjustment, C.warning, internalTotalAdjustment)}
              {renderGroup('Оборудование / доставка / прочее', '⚙️', others, totalOther, C.textSec, internalTotalOther)}
              {!progressOnly && newEstimateItem && <div style={{display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : (showMoney ? 'minmax(240px,2fr) 92px 108px 108px 42px' : 'minmax(240px,2fr) 92px 42px'), gap: '6px', marginTop: '10px', alignItems: 'center'}}>
                <input placeholder="Добавить строку вручную: название *" value={newEstimateItem.sectionId === section.id ? newEstimateItem.name : ''} onChange={e => setNewEstimateItem({...newEstimateItem, sectionId: section.id, name: e.target.value})} style={{...inp, marginBottom: 0, fontSize: '12px'}} />
                <input placeholder="Кол-во" type="text" inputMode="decimal" value={newEstimateItem.sectionId === section.id ? newEstimateItem.quantity : ''} onChange={e => /^\d*(?:[.,]\d*)?$/.test(e.target.value) && setNewEstimateItem({...newEstimateItem, sectionId: section.id, quantity: e.target.value.replace(',', '.')})} style={{...inp, marginBottom: 0, fontSize: '12px'}} />
                {showMoney && <input placeholder="Цена работ" type="text" inputMode="decimal" value={newEstimateItem.sectionId === section.id ? newEstimateItem.priceWork : ''} onChange={e => /^\d*(?:[.,]\d*)?$/.test(e.target.value) && setNewEstimateItem({...newEstimateItem, sectionId: section.id, priceWork: e.target.value.replace(',', '.')})} style={{...inp, marginBottom: 0, fontSize: '12px'}} />}
                {showMoney && <input placeholder="Цена мат." type="text" inputMode="decimal" value={newEstimateItem.sectionId === section.id ? newEstimateItem.priceMaterial : ''} onChange={e => /^\d*(?:[.,]\d*)?$/.test(e.target.value) && setNewEstimateItem({...newEstimateItem, sectionId: section.id, priceMaterial: e.target.value.replace(',', '.')})} style={{...inp, marginBottom: 0, fontSize: '12px'}} />}
                <button aria-label="Добавить" title="Добавить" disabled={toNum(newEstimateItem.quantity) <= 0 || newEstimateItem.sectionId !== section.id} onClick={() => {if (!newEstimateItem.name || newEstimateItem.sectionId !== section.id) return; const draft = {id: Date.now(), name: newEstimateItem.name, quantity: newEstimateItem.quantity, priceWork: newEstimateItem.priceWork, priceMaterial: newEstimateItem.priceMaterial}; const item = normalizeEstimateWorkingItem(draft, section.name); const sections = (selectedEstimate.sections || []).map((s, idx) => idx === si ? {...s, items: [...(s.items || []), item]} : s); const updated = {...selectedEstimate, sections}; setSelectedEstimate(updated); setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e)); persistEstimate(updated); setNewEstimateItem({sectionId: '', itemType: 'work', name: '', unit: 'м2', quantity: '', priceWork: '', priceMaterial: '', measurementBasis: ''});}} style={{...btnO, padding: '7px 12px'}}><Plus size={13} /></button>
              </div>}
            </div>
          </div>
        );
      })}
      {hiddenSections > 0 && <button type="button" onClick={() => setMobileExpandedRenderLists(prev => ({...prev, [sectionListKey]: true}))} style={{...btnB, width: '100%', justifyContent: 'center', marginBottom: '12px', fontSize: '12px'}}>Показать ещё {hiddenSections} разделов сметы</button>}
    </>
  );
}
