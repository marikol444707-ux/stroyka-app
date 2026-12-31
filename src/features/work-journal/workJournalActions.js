import { businessDate } from '../../utils/moscowTime';
import { roundKopecks } from '../../utils/formatMoney';
import { acceptanceQuantity } from './acceptanceQuantity';
import { confirmAction } from '../../utils/actionDialogs';
import { confirmWorkReceipts } from '../work-material-accounting/WorkReceiptChoice';
import { pricelistAssignments, workerPriceItems } from '../work-material-accounting/pricelistAssignments';
import { workMaterialAccountingEnabled } from '../work-material-accounting/materialSources';
import { sendWorkBatch, clearWorkBatch, workBatchScope } from '../work-material-accounting/workCommands';
import { clearSubmittedDrafts } from '../work-material-accounting/workDrafts';

export const WORK_SUBMIT_NOTICE = 'stroyka-work-submit-notice';

export function reportWorkSubmitted(message) {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(new CustomEvent(WORK_SUBMIT_NOTICE, {detail: message}));
}

export const createWorkJournalActions = ({
  API,
  companyContext,
  allBrigadeItems = [],
  materialTransfers = [],
  prepareWorkMaterialGroups,
  GENERAL_WORK_ROOM_NAME,
  addActivity,
  applyMaterialOverNormReason,
  autoFillNormMaterialsForWork,
  denormalizeMeasure,
  estimatePackage,
  estimateWorkKey,
  estimateDoneDrafts,
  estimateWorkMaterials,
  estimateWorkParams,
  estimatesList,
  fmtMeasure,
  isFinanceRole,
  isPersonalMaterialRole,
  materialNameKey,
  materialNormOverrunReason,
  materialWriteoffBlockMessage,
  masterProjectId,
  notify,
  pricelistItems: directoryItems,
  pricelists,
  projects,
  refreshData,
  roomMeasurementCheck,
  roomMeasurementMessage,
  rooms,
  selectedWorks,
  setConfirmAcceptedQty,
  setConfirmComment,
  setConfirmingEntry,
  setEstimateDoneDrafts,
  setEstimateWorkMaterials,
  setEstimateWorkParams,
  setEstimatesList,
  setMasterProjectId,
  setPricelistItems,
  setRejectComment,
  setRejectingEntry,
  setSelectedWorks,
  setWorkSubmitNotice,
  toNum,
  user,
}) => {
  const selectedCompanyHeaders = () => {
    const headers = {'Content-Type': 'application/json'};
    const companyId = Number(companyContext?.selectedCompanyId);
    if (Number.isSafeInteger(companyId) && companyId > 0) {
      headers['X-Company-Id'] = String(companyId);
      headers['X-Company-Mode'] = 'company';
    }
    return headers;
  };
  const confirmSources = async groups => {
    const rows = groups.flat();
    return !rows.length || (await confirmAction('При отправке работы будет списано:\n\n' + rows.map(row =>
      row.name + ': ' + fmtMeasure(row.quantity, row.unit) + '\n  с мастера ' + fmtMeasure(row.personalQuantity, row.unit)
      + ', со склада ' + fmtMeasure(row.warehouseQuantity, row.unit)).join('\n') + '\n\nОтправить работу и списать указанный расход?'));
  };
  const confirmWork = (project, groups, titles) => confirmWorkReceipts({
    API, headers:selectedCompanyHeaders(), groups, titles, project, user, transfers:materialTransfers, fallback:confirmSources,
  });
  const submitEstimateWorkDone = async (mi, displayQty, estimateDraftValueRef) => {
    const project = projects.find(p=>p.id===Number(masterProjectId));
    const est = estimatesList.find(e=>Number(e.id)===Number(mi.estId));
    if (!project || !est) return;
    const qty = toNum(mi.quantity);
    const done = toNum(mi.doneQuantity);
    const raw = denormalizeMeasure(displayQty, mi.unit);
    if (!Number.isFinite(raw) || raw <= done) { alert('Введите выполненный объём за сегодня — больше нуля.'); return; }
    if (qty>0 && raw>qty) { alert('Осталось выполнить '+fmtMeasure(Math.max(0,qty-done),mi.unit)+'. Уменьшите объём за сегодня.'); return; }
    const workKey = estimateWorkKey(mi.estId, mi.sectionIdx, mi.itemIdx);
    const estimateItemKey = mi.estimateItemKey || workKey;
    let params = estimateWorkParams[workKey]||{};
    if (mi.hiddenWork && !String(params.photoUrl || '').trim()) {
      alert('Скрытую работу нельзя отправить без фотоотчёта. Приложите фото выполненной работы.');
      return;
    }
    const deltaQty = Math.max(0, raw-done);
    const projectRoomsForWork = rooms.filter(room => room.project === project.name);
    if (!params.roomId && !String(params.roomName || '').trim()) {
      if (projectRoomsForWork.length > 0 && isPersonalMaterialRole()) {
        alert('Выберите помещение для закрытия объёма.');
        return;
      }
      params = { ...params, roomName: GENERAL_WORK_ROOM_NAME };
    }
    const roomCheck = params.roomId ? roomMeasurementCheck(project.name, params.roomId, params.surface||'Стены', deltaQty, mi.unit, mi.name) : null;
    if (roomCheck?.over>0) { alert(roomMeasurementMessage(roomCheck)); return; }
    const currentWorkMaterials = autoFillNormMaterialsForWork(project.name, mi.name, mi.section, deltaQty, mi.unit, estimateWorkMaterials[workKey] || [], {
      ...params,
      workPackage: estimatePackage(est),
    });
    setEstimateWorkMaterials(prev => ({ ...prev, [workKey]: currentWorkMaterials }));
    let usedMats = currentWorkMaterials
      .filter(m=>m.name)
      .map(m=>({sourcePreference:m.sourcePreference, personalOnly:m.personalOnly, name:m.name, quantity:toNum(m.quantity), unit:m.unit||'шт', workPackage:m.workPackage||estimatePackage(est), normQuantity:toNum(m.normQuantity), normSource:m.normSource||'', normRuleId:m.normRuleId||m.ruleId||'', normThicknessMm:m.normThicknessMm||m.thicknessMm||'', autoNorm:!!m.autoNorm, overNorm:toNum(m.normQuantity)>0 && toNum(m.quantity)>toNum(m.normQuantity)*1.1}));
    for (const m of usedMats) {
      if (toNum(m.quantity)<=0) { alert('Укажите количество материала «'+m.name+'» или снимите галочку.'); return; }
    }
    const blockMessage = materialWriteoffBlockMessage(project.name, usedMats);
    if (blockMessage) { alert(blockMessage); return; }
    const overReason = (await materialNormOverrunReason(project.name, mi.name, usedMats));
    if (overReason === null) return;
    usedMats = applyMaterialOverNormReason(project.name, usedMats, overReason);
    const newSections = est.sections.map((s,si)=>si===mi.sectionIdx?{...s,items:s.items.map((it,ii)=>ii===mi.itemIdx?{...it,doneQuantity:toNum(it.doneQuantity)+deltaQty}:it)}:s);
    const customerPricePerUnit = toNum(mi.pricePerUnit || mi.price || 0) || (toNum(mi.priceWork || 0) + toNum(mi.priceMaterial || 0));
    const fixedExecutionPrice = toNum(mi.executionPricePerUnit || mi.internalPricePerUnit || mi.masterPricePerUnit || mi.contractorPricePerUnit || mi.executorPricePerUnit);
    const executionCoeff = toNum(mi.executionCoefficient || mi.internalCoefficient || mi.masterCoefficient || mi.contractorCoefficient || mi.executorCoefficient);
    const executionPricePerUnit = fixedExecutionPrice > 0 ? fixedExecutionPrice : (executionCoeff > 0 ? customerPricePerUnit * executionCoeff : 0);
    const executionPriceMode = fixedExecutionPrice > 0 ? 'fixed' : (executionCoeff > 0 ? 'coefficient' : 'not_set');
    if (isPersonalMaterialRole() && executionPricePerUnit <= 0) {
      alert('По этой работе не назначена цена исполнителю. Директор или замдиректора должен задать цену/коэффициент в смете или договорной позиции.');
      return;
    }
    const updated = {
      ...est,
      expectedRevision: est.revision,
      sections:newSections,
      _workJournalMaterials:{[estimateItemKey]:usedMats},
      _workJournalParams:{[estimateItemKey]:{
        ...params,
        roomId: params.roomId ? Number(params.roomId) : null,
        roomName: params.roomName || roomCheck?.room?.name || '',
        surface: params.surface || 'Стены',
        workPackage: estimatePackage(est),
        estimateItemName: mi.name,
        estimateItemKey,
        contractItemId: mi.contractItemId || null,
        customerPricePerUnit,
        customerTotal: deltaQty * customerPricePerUnit,
        executionPricePerUnit,
        executionTotal: deltaQty * executionPricePerUnit,
        executionPriceMode,
        photoUrl: params.photoUrl || '',
      }},
    };
    let submittedBatch;
    if (workMaterialAccountingEnabled()) {
      try {
        updated._workJournalMaterials[estimateItemKey] = prepareWorkMaterialGroups(project.name, [usedMats])[0];
        const groups = [updated._workJournalMaterials[estimateItemKey]];
        if (!(materialTransfers.length ? await confirmWork(project, groups, [mi.name]) : await confirmSources(groups))) return;
        submittedBatch = await sendWorkBatch({ API, scope: workBatchScope(companyContext, user), commands: [
          { path: '/estimates/' + est.id, method: 'PUT', payload: updated,
            drafts: [{kind:'estimate',key:workKey,done:estimateDoneDrafts?.[workKey],materials:currentWorkMaterials,params:estimateWorkParams[workKey]}] },
        ] });
      } catch (error) { alert(error.message); return; }
    } else {
    const res = await fetch(API+'/estimates/'+est.id,{method:'PUT',headers:selectedCompanyHeaders(),body:JSON.stringify(updated)});
    if (!res.ok) {
      const er = await res.json().catch(()=>({}));
      alert('Не удалось отправить работу: '+(er.detail?.message||er.detail||res.status));
      return;
    }
    }
    setEstimatesList(prev=>prev.map(e=>Number(e.id)===Number(est.id)?{...est,sections:newSections}:e));
    if (submittedBatch) clearSubmittedDrafts(submittedBatch, {setEstimateDoneDrafts,setEstimateWorkMaterials,setEstimateWorkParams,estimateDraftValueRef});
    else {
      setEstimateDoneDrafts(prev=>{const next={...prev};delete next[workKey];return next;});
      if (estimateDraftValueRef) delete estimateDraftValueRef.current[workKey];
      setEstimateWorkMaterials(prev=>{const next={...prev};delete next[workKey];return next;});
      setEstimateWorkParams(prev=>{const next={...prev};delete next[workKey];return next;});
    }
    await refreshData();
    if (workMaterialAccountingEnabled()) clearWorkBatch(workBatchScope(companyContext, user));
    const sent = updated._workJournalMaterials[estimateItemKey]?.length
      ? 'Работа отправлена на проверку. Расход материалов указан.'
      : 'Работа отправлена на проверку без списка материалов. Если был расход, проверьте, оприходован ли материал и хватает ли остатка.';
    notify('Работа отправлена в ЖПР: '+mi.name,'work');
    reportWorkSubmitted(sent);
    if (typeof setWorkSubmitNotice === 'function') setWorkSubmitNotice(sent);
  };

  const addMasterWorks = async () => {
    const project = projects.find(p=>p.id===Number(masterProjectId));
    if (!project) return;
    const pricelistItems = workerPriceItems(directoryItems, allBrigadeItems, project, companyContext?.selectedCompanyId, workMaterialAccountingEnabled());
    const pl = pricelists.find(p=>p.id===project.pricelistId);
    const coeff = pl?pl.coefficient:1.0;
    const now = new Date();
    let hasWork = false;
    const selectedEntries = Object.entries(selectedWorks).filter(([itemId,workData])=>{
      const item = pricelistItems.find(i=>i.id===Number(itemId));
      return item && workData.quantity && toNum(workData.quantity)>0;
    });
    if (!selectedEntries.length) { alert('Введите количество хотя бы для одной работы'); return; }
    const projectRoomsForWork = rooms.filter(room => room.project === project.name);
    const normalizedSelectedEntries = selectedEntries.map(([itemId, workData]) => {
      if (!workData.roomId && !String(workData.roomName || '').trim() && projectRoomsForWork.length === 0) {
        return [itemId, { ...workData, roomName: GENERAL_WORK_ROOM_NAME }];
      }
      return [itemId, workData];
    });
    if (workMaterialAccountingEnabled()) {
      for (const [itemId, work] of normalizedSelectedEntries) {
        const item = pricelistItems.find(row => row.id === Number(itemId));
        if (!pricelistAssignments(allBrigadeItems, project, item, companyContext?.selectedCompanyId)
          .some(line => line.id === Number(work.contractItemId))) {
          alert('Выберите назначенную вам договорную позицию для работы «' + item.name + '».');
          return;
        }
      }
    }
    const plannedUsage = {};
    for (const [itemId, workData] of normalizedSelectedEntries) {
      const item = pricelistItems.find(i=>i.id===Number(itemId));
      if (!workData.roomId && !String(workData.roomName || '').trim()) {
        if (projectRoomsForWork.length > 0 && isPersonalMaterialRole()) {
          alert('Выберите помещение для работы «'+item.name+'».');
          return;
        }
      }
      const roomCheck = workData.roomId ? roomMeasurementCheck(project.name, workData.roomId, workData.surface||'Стены', workData.quantity, item.unit, item.name) : null;
      if (roomCheck?.over>0) { alert(roomMeasurementMessage(roomCheck)); return; }
      for (const m of (workData.materials||[]).filter(mm=>mm.name)) {
        const qty = toNum(m.quantity);
        if (qty<=0) { alert('Укажите количество материала «'+m.name+'» для работы «'+item.name+'» или снимите галочку.'); return; }
        const workPackage = m.workPackage || 'Прайс';
        const key = JSON.stringify([materialNameKey(m.name), workPackage, m.unit || 'шт']);
        if (!plannedUsage[key]) plannedUsage[key] = {name:m.name, unit:m.unit||'шт', workPackage, quantity:0};
        plannedUsage[key].quantity += qty;
      }
    }
    const blockMessage = materialWriteoffBlockMessage(project.name, Object.values(plannedUsage));
    if (!workMaterialAccountingEnabled() && blockMessage) { alert(blockMessage); return; }
    const overrunReasons = {};
    for (const [itemId, workData] of normalizedSelectedEntries) {
      const item = pricelistItems.find(i=>i.id===Number(itemId));
      if (!item) continue;
      const overReason = (await materialNormOverrunReason(project.name, item.name, workData.materials||[]));
      if (overReason === null) return;
      if (overReason) overrunReasons[itemId] = overReason;
    }
    const commands = [];
    let preparedGroups;
    if (workMaterialAccountingEnabled()) {
      try { preparedGroups = prepareWorkMaterialGroups(project.name, normalizedSelectedEntries.map(([, work]) =>
        (work.materials || []).map(material => ({ ...material, workPackage: material.workPackage || 'Прайс' })))); }
      catch (error) { alert(error.message); return; }
      try {
        const titles = normalizedSelectedEntries.map(([key])=>pricelistItems.find(item=>item.id===Number(key))?.name);
        if (!(materialTransfers.length ? await confirmWork(project, preparedGroups, titles) : await confirmSources(preparedGroups))) return;
      } catch (error) { alert(error.message); return; }
    }
    let groupIndex = 0;
    for (const [itemId,workData] of normalizedSelectedEntries) {
      const item = pricelistItems.find(i=>i.id===Number(itemId));
      if (!item) continue;
      hasWork = true;
      const contractLine = workMaterialAccountingEnabled()
        ? allBrigadeItems.find(line => line.id === Number(workData.contractItemId)) : null;
      const ppu = contractLine ? toNum(contractLine.priceBrigade) : item.price*coeff;
      const workQty = toNum(workData.quantity);
      const total = workQty*ppu;
      const reason = overrunReasons[itemId] || '';
      const usedMats=(preparedGroups ? preparedGroups[groupIndex++] : workData.materials||[]).filter(m=>m.name&&toNum(m.quantity)>0).map(m=>{const over=toNum(m.normQuantity)>0&&toNum(m.quantity)>toNum(m.normQuantity)*1.1;return {...m,name:m.name,quantity:toNum(m.quantity),unit:m.unit||'шт',workPackage:m.workPackage||'Прайс',normQuantity:toNum(m.normQuantity),normSource:m.normSource||'',normRuleId:m.normRuleId||m.ruleId||'',normThicknessMm:m.normThicknessMm||m.thicknessMm||'',autoNorm:!!m.autoNorm,overNorm:over,overNormReason:over?reason:''};});
      if (!preparedGroups) {
        for (const material of usedMats) {
          if (material.personalOnly) material.personalQuantity = material.quantity;
        }
      }
      const workPayload = {contractItemId:contractLine?.id || null,masterId:user.id,masterName:user.name,project:project.name,projectId:Number(project.id)>0?Number(project.id):null,description:item.name,unit:item.unit,quantity:workQty,pricePerUnit:ppu,total,customerPricePerUnit:ppu,customerTotal:total,executionPricePerUnit:ppu,executionTotal:total,executionPriceMode:'pricelist',date:businessDate(now, companyContext?.selectedCompany?.timeZone),comment:workData.comment||'',photoUrl:workData.photoUrl||'',materialsUsed:usedMats,workPackage:'Прайс',roomId:workData.roomId?Number(workData.roomId):null,roomName:workData.roomName||'',surface:workData.surface||'Стены',estimateItemName:item.name};
      if (workMaterialAccountingEnabled()) { commands.push({ path: '/work-journal', method: 'POST', payload: workPayload, drafts:[{kind:'pricelist',key:itemId,selection:selectedWorks[itemId]}] }); continue; }
      const wjRes = await fetch(API+'/work-journal', {method:'POST', headers:selectedCompanyHeaders(), body:JSON.stringify(workPayload)});
      if(!wjRes.ok){const er=await wjRes.json().catch(()=>({}));alert('Не удалось отправить работу: '+(er.detail||'ошибка'));return;}
    }
    if (!hasWork) { alert('Введите количество хотя бы для одной работы'); return; }
    let submittedBatch;
    if (workMaterialAccountingEnabled()) {
      try { submittedBatch = await sendWorkBatch({ API, scope: workBatchScope(companyContext, user), commands }); }
      catch (error) { alert(error.message); return; }
    }
    notify(user.name+' отправил работы','work');
    await refreshData();
    if (submittedBatch) clearSubmittedDrafts(submittedBatch, {setSelectedWorks});
    else { setSelectedWorks({}); setMasterProjectId(''); setPricelistItems([]); }
    if (workMaterialAccountingEnabled()) clearWorkBatch(workBatchScope(companyContext, user));
    const sent = 'Работы отправлены на проверку.';
    reportWorkSubmitted(sent);
    if (typeof setWorkSubmitNotice === 'function') setWorkSubmitNotice(sent);
  };

  const openConfirmModal = (e) => {
    const fallbackPpu = (Number(e.executionPricePerUnit||0)===0 && Number(e.quantity||0)>0) ? (Number(e.executionTotal||0)/Number(e.quantity||0)) : Number(e.executionPricePerUnit||0);
    let proposedMaterials = [];
    const rawMaterials = Array.isArray(e.materialsUsed) ? e.materialsUsed : [];
    if (!rawMaterials.length && typeof autoFillNormMaterialsForWork === 'function' && Number(e.estimateId) > 0) {
      try {
        proposedMaterials = autoFillNormMaterialsForWork(
          e.project || '', e.description || '', e.sectionName || '', Number(e.quantity || 0), e.unit || '',
          (estimateWorkMaterials && e.estimateItemKey && estimateWorkMaterials[e.estimateItemKey]) || [],
          {workPackage: e.workPackage || ''},
        ).filter(m => m && m.name && toNum(m.quantity) > 0);
      } catch (_) {
        proposedMaterials = [];
      }
    }
    setConfirmingEntry({...e, _ppu: fallbackPpu, _proposedMaterials: proposedMaterials});
    setConfirmAcceptedQty(String(acceptanceQuantity(toNum(e.quantity)) || ''));
    setConfirmComment('');
  };

  const confirmJ = async (e, acceptedQty, comment, materialsUsed) => {
    if (e.hiddenWork && !String(e.photoUrl || '').trim()) {
      alert('Скрытую работу нельзя подтвердить без фотоотчёта. Сначала исполнитель должен приложить фото.');
      return;
    }
    const planQty = acceptanceQuantity(toNum(e.quantity||0));
    const accepted = (acceptedQty===undefined||acceptedQty===null||acceptedQty==='')?planQty:acceptanceQuantity(toNum(acceptedQty));
    if (accepted < planQty && !comment?.trim()) {
      alert('Укажите причину неполной приёмки');
      return;
    }
    const ppu = Number(e._ppu||e.executionPricePerUnit||0) || (Number(e.executionTotal||0)/Math.max(1, planQty));
    const customerPpu = Number(e.customerPricePerUnit||0) || (Number(e.customerTotal||0)/Math.max(1, planQty));
    const newTotal = roundKopecks(accepted * ppu);
    const newCustomerTotal = roundKopecks(accepted * customerPpu);
    const body = {
      status:'Подтверждено',
      confirmedBy:user.name,
      confirmedAt:businessDate(new Date(), companyContext?.selectedCompany?.timeZone),
      quantity: accepted,
    };
    if (typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole)) {
      body.total = newTotal;
      body.pricePerUnit = ppu;
      body.executionPricePerUnit = ppu;
      body.executionTotal = newTotal;
      body.customerPricePerUnit = customerPpu;
      body.customerTotal = newCustomerTotal;
    }
    if(comment) body.comment = comment;
    if (Array.isArray(materialsUsed) && materialsUsed.length) {
      body.materialsUsed = materialsUsed.map(material => ({
        ...material,
        quantity: toNum(material.quantity),
        unit: material.unit || 'шт',
        workPackage: material.workPackage || e.workPackage || 'Основная',
        autoNorm: material.autoNorm !== false,
      })).filter(material => material.name && material.quantity > 0);
    }
    const res = await fetch(API+'/work-journal/'+e.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if (!res.ok) {
      const er = await res.json().catch(()=>({}));
      alert('Не удалось подтвердить работу: '+(er.detail||er.error||res.status));
      return;
    }
    await refreshData();
    setConfirmingEntry(null); setConfirmAcceptedQty(''); setConfirmComment('');
    const msg = (accepted<planQty)?('Принято '+accepted+' из '+planQty+' '+(e.unit||'')+' · '+e.description):'Работа подтверждена: '+e.description;
    notify(msg,'work'); addActivity(msg);
  };

  const rejectJ = async (e,c) => {
    const res = await fetch(API+'/work-journal/'+e.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'Отклонено',confirmedBy:user.name,comment:c||''})});
    if (!res.ok) {
      const er = await res.json().catch(()=>({}));
      alert('Не удалось отклонить работу: '+(er.detail||er.error||res.status));
      return;
    }
    await refreshData(); setRejectingEntry(null); setRejectComment('');
  };

  return {
    addMasterWorks,
    confirmJ,
    openConfirmModal,
    rejectJ,
    submitEstimateWorkDone,
  };
};
