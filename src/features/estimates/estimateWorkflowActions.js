import { confirmAction } from '../../utils/actionDialogs';
import { applyConfirmedEstimateStatuses, estimateMutationPayload, estimateSaveFailure, readEstimateMutationResponse } from './estimateSaveClient';
import { captureEstimateSelection, isEstimateSelectionCurrent } from './useEstimateSelection';
import {
  activeEstimateFromList,
  estimateHasLoadedSections,
  estimateUpdatedTs,
  isGlobalEstimateTemplate,
  normalizeEstimateList,
  sameEstimateGroup,
} from '../../utils/estimateUtils';
import {
  buildEstimateDiffDocumentPayload,
  buildProjectEstimateDiffSummaryPayload,
} from '../../utils/estimateDiffDocumentUtils';
import { signedEstimateChangeTotal } from '../../utils/estimateChangeUtils';
import { estimateChangeAutoDecision } from '../../utils/estimateReviewUtils';
import { fmtMeasure, toNum } from '../../utils/measureUtils';
import { formatRub } from '../../utils/formatMoney';

export const createEstimateWorkflowActions = ({
  API,
  estimatesList = [],
  setEstimatesList,
  setSelectedEstimate,
  estimateSelectionRef,
  estimateListRef,
  beginEstimateSave,
  markEstimateDeleted,
  estimateReconciliations = [],
  setEstimateReconciliations,
  unexpectedWorksList = [],
  isApprovedEstimateChangeStatus,
  buildEstimateDiffDocContent,
  buildEstimateReconciliationDocContent,
  buildProjectEstimateDiffSummaryDocContent,
  apiAuthHeaders,
  showPreview,
  refreshData,
  user = {},
  notify = () => {},
  setActiveProjectTab = () => {},
  setActiveTabGroup = () => {},
  setShowForm = () => {},
  setActivePage = () => {},
  setEstimatesTab = () => {},
  queueEstimateDiffReviewTask = async () => {},
  autoReconcileEstimateChanges = async () => {},
  queueEstimateQualityReviewTask = async () => {},
  queueEstimateNormReviewTask = async () => {},
  fetchFn = fetch,
  alertFn = window.alert,
  confirmFn = confirmAction,
}) => {
  const mergeEstimateDetail = (estimate, fullRaw) => {
    const normalized = normalizeEstimateList([fullRaw])[0] || fullRaw;
    return {...estimate, ...normalized, sectionsLoaded:true};
  };

  const loadEstimateDetails = async (estimates, isCurrent = () => true, options = {}) => {
    const pending = (estimates || []).filter(estimate => estimate?.id && !estimateHasLoadedSections(estimate));
    if (!pending.length) return estimates || [];
    const ids = [...new Set(pending.map(estimate => Number(estimate.id)).filter(Number.isInteger))];
    if (!ids.length) return estimates || [];
    const statementProjectId = Number(options?.statementProjectId);
    const statementQuery = Number.isInteger(statementProjectId) && statementProjectId > 0
      ? '&statement_project_id=' + encodeURIComponent(statementProjectId) : '';
    const res = await fetchFn(API + '/estimates?summary=false&ids='
      + encodeURIComponent(ids.join(',')) + statementQuery, undefined);
    if (!res.ok) throw new Error(await res.text());
    const details = await res.json();
    const byId = new Map((Array.isArray(details) ? details : []).map(detail => [String(detail?.id), detail]));
    if (pending.some(estimate => !byId.has(String(estimate.id)))) {
      throw new Error('Сервер не вернул все запрошенные сметы');
    }
    if (pending.some(estimate => {
      const detail = byId.get(String(estimate.id));
      return detail.sectionsLoaded !== true || !Array.isArray(detail.sections);
    })) {
      throw new Error('Сервер не вернул полные разделы запрошенных смет');
    }
    const mergedById = new Map(pending.map(estimate => [String(estimate.id), mergeEstimateDetail(estimate, byId.get(String(estimate.id)))]));
    if (isCurrent()) {
      // Only fill the exact list snapshot that initiated the GET.
      const originals = new Map(pending.map(estimate => [String(estimate.id), estimate]));
      setEstimatesList(prev => (prev||[]).map(estimate =>
        originals.get(String(estimate.id)) === estimate ? mergedById.get(String(estimate.id)) : estimate));
    }
    return (estimates || []).map(estimate => mergedById.get(String(estimate?.id)) || estimate);
  };

  const loadEstimateDetail = async (estimate, isCurrent) => {
    if (!estimate?.id || estimateHasLoadedSections(estimate)) return estimate;
    const [loaded] = await loadEstimateDetails([estimate], isCurrent);
    return loaded || estimate;
  };

  const openEstimateDetail = async (estimate) => {
    setSelectedEstimate(estimate);
    const token = captureEstimateSelection(estimateSelectionRef, estimate?.id);
    try {
      const full = await loadEstimateDetail(estimate, () => isEstimateSelectionCurrent(estimateSelectionRef, token));
      if (!isEstimateSelectionCurrent(estimateSelectionRef, token)) return null;
      if (full && full !== estimate) setSelectedEstimate(full, {fromServer: true});
      return full;
    } catch (err) {
      if (!isEstimateSelectionCurrent(estimateSelectionRef, token)) return null;
      alertFn('Не удалось загрузить смету: ' + (err?.message || err));
      return estimate;
    }
  };

  const estimateDiffBaseFor = (est) => {
    const group = (estimatesList||[])
      .filter(e=>!isGlobalEstimateTemplate(e) && est?.id!==e.id && sameEstimateGroup(e,est))
      .sort((a,b)=>(estimateUpdatedTs(b)||Number(b.id||0))-(estimateUpdatedTs(a)||Number(a.id||0)));
    return group.find(e=>e.status==='Активная') || group[0] || null;
  };

  const buildEstimateDiffContent = (baseEst, nextEst) => buildEstimateDiffDocContent(buildEstimateDiffDocumentPayload({
    baseEstimate: baseEst,
    nextEstimate: nextEst,
    unexpectedWorksList,
    isApprovedEstimateChangeStatus,
    estimateChangeAutoDecision,
  }));

  const openEstimateDiffPreview = async (baseEst, nextEst, title = 'Сопоставительная ведомость') => {
    if (!baseEst?.id || !nextEst?.id) {
      alertFn('Не найдена базовая и новая смета для сравнения');
      return false;
    }
    try {
      const [fullBase, fullNext] = await loadEstimateDetails([baseEst, nextEst]);
      showPreview(buildEstimateDiffContent(fullBase, fullNext), title);
      return true;
    } catch (err) {
      alertFn('Не удалось построить ведомость: ' + (err?.message || err));
      return false;
    }
  };

  const openProjectEstimateDiffSummary = async (projectName, pairs = []) => {
    const validPairs = (pairs || []).filter(pair => pair?.base?.id && pair?.next?.id);
    if (!validPairs.length) {
      alertFn('Для объекта пока нет пар предыдущих и активных смет');
      return false;
    }
    try {
      const sourceEstimates = validPairs.flatMap(pair => [pair.base, pair.next]);
      const loaded = await loadEstimateDetails(sourceEstimates);
      const byId = new Map(loaded.map(estimate => [String(estimate.id), estimate]));
      const fullPairs = validPairs.map(pair => ({
        base: byId.get(String(pair.base.id)) || pair.base,
        next: byId.get(String(pair.next.id)) || pair.next,
      }));
      const payload = buildProjectEstimateDiffSummaryPayload({ projectName, pairs: fullPairs });
      showPreview(buildProjectEstimateDiffSummaryDocContent(payload), 'Свод изменений смет по объекту');
      return true;
    } catch (err) {
      alertFn('Не удалось построить свод изменений: ' + (err?.message || err));
      return false;
    }
  };

  const estimateReconciliationsForProject = (projectName) => (estimateReconciliations||[])
    .filter(r=>r.projectName===projectName)
    .sort((a,b)=>Number(b.id||0)-Number(a.id||0));

  const buildEstimateReconciliationContent = (rec) => buildEstimateReconciliationDocContent(rec);

  const loadEstimateReconciliationDetail = async (recOrId) => {
    const id = typeof recOrId === 'object' ? recOrId?.id : recOrId;
    if (!id) return null;
    const cached = typeof recOrId === 'object' && Array.isArray(recOrId.items) ? recOrId : null;
    if (cached) return cached;
    const res = await fetchFn(API+'/estimate-reconciliations/'+id,{headers:apiAuthHeaders()});
    const data = await res.json().catch(()=>({}));
    if (!res.ok) throw new Error(data.detail || 'Не удалось загрузить сверку');
    setEstimateReconciliations(prev=>(prev||[]).map(r=>Number(r.id)===Number(id)?{...r,...data}:r));
    return data;
  };

  const openEstimateReconciliationPreview = async (recOrId) => {
    try {
      const detail = await loadEstimateReconciliationDetail(recOrId);
      if (detail) showPreview(buildEstimateReconciliationContent(detail),'Сверка смет № '+detail.id);
    } catch(e) {
      alertFn(e.message || 'Не удалось открыть сверку');
    }
  };

  const createEstimateReconciliation = async (baseEst, nextEst, options={}) => {
    if (!baseEst?.id || !nextEst?.id) {
      if (!options.silent) alertFn('Не найдена базовая и новая смета для сверки');
      return null;
    }
    try {
      const label = row => (row.name || 'Смета № '+row.id) + (row.version ? ' (версия '+row.version+')' : '');
      if (!options.silent && !(await confirmFn('Создать черновик сверки «'+label(baseEst)+'» и «'+label(nextEst)+'»?'))) return null;
      const res = await fetchFn(API+'/estimate-reconciliations',{method:'POST',headers:apiAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({baseEstimateId:baseEst.id,nextEstimateId:nextEst.id,notes:options.notes||''})});
      const data = await res.json().catch(()=>({}));
      if (!res.ok) throw new Error(data.detail || 'Не удалось создать сверку');
      const detail = await loadEstimateReconciliationDetail(data.id);
      if (detail) {
        setEstimateReconciliations(prev=>[detail,...(prev||[]).filter(r=>Number(r.id)!==Number(detail.id))]);
        if (!options.silent && options.preview !== false) showPreview(buildEstimateReconciliationContent(detail),'Сверка смет № '+detail.id);
      }
      if (!options.silent) await refreshData();
      return detail || data;
    } catch(e) {
      if (!options.silent) alertFn(e.message || 'Не удалось создать сверку');
      return null;
    }
  };

  const approveEstimateReconciliation = async (rec) => {
    if (!rec?.id) return;
    if (!(await confirmFn('Утвердить сверку смет № '+rec.id+'? После этого она будет считаться подписанным документом в реестре.'))) return;
    const res = await fetchFn(API+'/estimate-reconciliations/'+rec.id,{method:'PUT',headers:apiAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({status:'Утверждена'})});
    const data = await res.json().catch(()=>({}));
    if (!res.ok) { alertFn(data.detail || 'Не удалось утвердить сверку'); return; }
    setEstimateReconciliations(prev=>(prev||[]).map(r=>Number(r.id)===Number(rec.id)?{...r,status:'Утверждена',approvedBy:user.name,approvedAt:new Date().toISOString().slice(0,10)}:r));
    await refreshData();
  };

  const estimateChangeTypeForComparisonRow = (row) => row?.status === 'Сверх сметы'
    ? 'Дополнительный объём к строке сметы'
    : row?.status === 'В смете больше'
      ? 'Исключение объёма'
      : '';

  const estimateChangeForComparisonRow = (projectName, row) => {
    const changeType = estimateChangeTypeForComparisonRow(row);
    if (!changeType) return null;
    return (unexpectedWorksList || []).find(u =>
      u.projectName === projectName &&
      u.changeType === changeType &&
      Number(u.estimateId || 0) === Number(row.estimateId || 0) &&
      (u.sectionName || '') === (row.sectionName || '') &&
      (u.estimateItemName || '') === (row.itemName || '') &&
      !['Отклонено', 'Включено в новую смету'].includes(u.status || '')
    ) || null;
  };

  const createEstimateChangeFromComparisonRow = async (project, row) => {
    const changeType = estimateChangeTypeForComparisonRow(row);
    if (!project || !changeType) return;
    const existing = estimateChangeForComparisonRow(project.name, row);
    if (existing) {
      alertFn('Изменение по этой строке уже оформлено: ' + (existing.status || ''));
      setActiveProjectTab('Изменения к смете');
      setActiveTabGroup('work');
      return;
    }
    const unit = row.expectedUnit || row.planUnit || '';
    const deltaQty = row.status === 'Сверх сметы' ? toNum(row.overQty) : toNum(row.shortageQty);
    if (deltaQty <= 0) return;
    const price = toNum(row.price);
    const total = deltaQty * price;
    const reason = row.status === 'Сверх сметы'
      ? 'По обмеру помещений требуется больше, чем указано в активной смете: ' + fmtMeasure(row.measuredQty, unit) + ' против ' + fmtMeasure(row.planQty, row.planUnit) + '.'
      : 'По обмеру помещений требуется меньше, чем указано в активной смете: ' + fmtMeasure(row.measuredQty, unit) + ' против ' + fmtMeasure(row.planQty, row.planUnit) + '.';
    const payload = {
      projectName: project.name,
      description: row.itemName,
      unit,
      quantity: deltaQty,
      ...(['сметчик','директор','зам_директора'].includes(user.role) ? {price,total} : {}),
      addedBy: user.name,
      addedByRole: user.role,
      status: 'Ожидает согласования',
      notes: 'Создано из панели «Смета ↔ обмеры помещений». Основание: ' + row.basisLabel + '.',
      changeType,
      estimateId: row.estimateId,
      sectionName: row.sectionName,
      estimateItemName: row.itemName,
      baseQuantity: row.planQty,
      newRequiredQuantity: row.measuredQty,
      deltaQuantity: deltaQty,
      reason,
    };
    const res = await fetchFn(API + '/unexpected-works', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alertFn(data.detail || 'Не удалось оформить изменение');
      return;
    }
    notify('Оформлено изменение к смете: ' + row.itemName, 'unexpected');
    await refreshData();
    setActiveProjectTab('Изменения к смете');
    setActiveTabGroup('work');
    setShowForm(false);
  };

  const includeChangesInNewEstimate = async (project, est, rows) => {
    if (!project || !est || !rows?.length) return;
    const signedTotal = signedEstimateChangeTotal(rows);
    const msg = 'Создать новую активную версию сметы "' + (est.name || '') + '" и включить изменений: ' + rows.length + ' на ' + (signedTotal > 0 ? '+' : '') + formatRub(signedTotal) + archiveEstimateNotice;
    if (!(await confirmFn(msg))) return;
    const token = captureEstimateSelection(estimateSelectionRef, estimateSelectionRef?.current.id);
    const res = await fetchFn(API + '/estimates/' + est.id + '/include-changes', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(estimateMutationPayload(est, {changeIds: rows.map(u => u.id), updatedBy: user.name})),
    });
    const data = await res.json().catch(() => ({}));
    if (!isEstimateSelectionCurrent(estimateSelectionRef, token)) return;
    if (!res.ok) {
      alertFn(data.detail?.message || data.detail || 'Не удалось включить изменения в смету');
      return;
    }
    await refreshData();
    if (!isEstimateSelectionCurrent(estimateSelectionRef, token)) return;
    const next = data.estimate || null;
    if (next) {
      setSelectedEstimate(next);
      setActivePage('estimates');
      setEstimatesTab('list');
    }
    notify('Создана новая версия сметы: ' + (next?.name || ''), 'estimate');
  };

  const setEstimateStatusRemote = async (est, status, name) => {
    const activate = status === 'Активная' && name === undefined;
    if (!est?.id) return false;
    const token = captureEstimateSelection(estimateSelectionRef, estimateSelectionRef?.current.id);
    const operation = !estimateSelectionRef || estimateSelectionRef.current.id === est.id
      ? beginEstimateSave?.(est, {fullSnapshot: false}) : null;
    const isCurrent = () => operation ? operation.isCurrent() : isEstimateSelectionCurrent(estimateSelectionRef, token);
    let diffBase = activate
      ? activeEstimateFromList((estimatesList || []).filter(e => !isGlobalEstimateTemplate(e) && e.id !== est.id && sameEstimateGroup(e, est) && e.status === 'Активная'))
      : null;
    let fullEstimate = est;
    if (activate) {
      try {
        const loaded = await loadEstimateDetails(diffBase ? [diffBase, est] : [est], isCurrent);
        if (diffBase) diffBase = loaded[0] || diffBase;
        fullEstimate = loaded[diffBase ? 1 : 0] || est;
      } catch (error) {
        if (!isCurrent()) return false;
        if (operation) operation.finish(estimateSaveFailure(error));
        else alertFn('Не удалось загрузить строки редакций перед активацией: ' + (error?.message || error));
        return false;
      }
    }
    if (!isCurrent()) return false;
    const statusOriginals = estimateListRef?.current || estimatesList;
    let data;
    try {
      const res = await fetchFn(API + '/estimates/' + est.id + '/status', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(estimateMutationPayload(est, {status, name})),
      });
      data = await readEstimateMutationResponse(res);
    } catch (error) {
      if (!isCurrent()) return false;
      if (operation) operation.finish(estimateSaveFailure(error));
      else alertFn(error.message);
      return false;
    }
    if (!isCurrent()) return true;
    const updated = {...fullEstimate, status, revision: data.revision, ...(data.name != null ? {name: data.name} : {})};
    const affected = data.affectedEstimates || [{id: est.id, previousRevision: est.revision, revision: data.revision, status}];
    let nextEstimates;
    setEstimatesList(previous => {
      nextEstimates = applyConfirmedEstimateStatuses(previous, statusOriginals, affected);
      return nextEstimates;
    });
    if (operation) operation.finish({status: 'saved', revision: data.revision, estimate: updated});
    else if (estimateSelectionRef?.current.estimate) {
      const selected = estimateSelectionRef.current.estimate;
      const [acknowledged] = applyConfirmedEstimateStatuses([selected], [selected], affected);
      if (acknowledged !== selected) {
        const metadataSave = beginEstimateSave?.(selected, {fullSnapshot: false});
        metadataSave?.finish({status: 'saved', revision: acknowledged.revision, estimate: acknowledged});
        // Our metadata acknowledgement advances the selection revision, while
        // the same activation may still queue reviews for its confirmed snapshot.
        token.revision = estimateSelectionRef.current.revision;
      }
    } else if (!estimateSelectionRef) {
      setSelectedEstimate(prev => prev && prev.id === est.id ? updated : prev);
    }
    if (activate) {
      if (diffBase) {
        const existingReconciliation = (estimateReconciliations || []).find(rec => (
          Number(rec?.baseEstimateId || 0) === Number(diffBase.id)
          && Number(rec?.nextEstimateId || 0) === Number(updated.id)
        ));
        if (!existingReconciliation) {
          const reconciliation = await createEstimateReconciliation(diffBase, updated, { silent: true, preview: false });
          if (!isCurrent()) return true;
          if (!reconciliation) {
            alertFn('Смета активирована, но серверную сверку редакций создать не удалось. Откройте объект → Изменения к смете и повторите сверку.');
          }
        }
        if (!isCurrent()) return true;
        await queueEstimateDiffReviewTask(diffBase, updated, 'Смета активирована');
        if (!isCurrent()) return true;
        await autoReconcileEstimateChanges(diffBase, updated, 'Смета активирована');
      }
      if (!isCurrent()) return true;
      await queueEstimateQualityReviewTask(updated, 'Смета активирована');
      if (!isCurrent()) return true;
      await queueEstimateNormReviewTask(updated, 'Смета активирована', nextEstimates);
    }
    if (isCurrent()) notify(name === undefined ? 'Статус сметы изменён: ' + status : 'Название сметы изменено', 'estimate');
    return true;
  };

  const deleteEstimateRemote = async (est) => {
    if (!est?.id) return false;
    const title = est.name || 'смету';
    const token = captureEstimateSelection(estimateSelectionRef, estimateSelectionRef?.current.id);
    if (!(await confirmFn('Удалить смету "' + title + '" безвозвратно? Если смета уже связана с ЖПР, АОСР, договорными позициями или материалами, сервер не даст удалить ее, чтобы не потерять историю объекта.'))) return false;
    let res;
    try {
      res = await fetchFn(API + '/estimates/' + est.id + '?hard=true&expectedRevision=' + encodeURIComponent(estimateMutationPayload(est).expectedRevision), {method: 'DELETE'});
    } catch (error) {
      if (!isEstimateSelectionCurrent(estimateSelectionRef, token)) return false;
      alertFn('Не удалось связаться с сервером для удаления сметы: ' + (error?.message || error));
      return false;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (!isEstimateSelectionCurrent(estimateSelectionRef, token)) return false;
      alertFn(data.detail?.message || data.detail || 'Не удалось удалить смету' + (res.status ? ' (HTTP ' + res.status + ')' : ''));
      return false;
    }
    setEstimatesList(prev => (prev || []).filter(e => e.id !== est.id));
    if (isEstimateSelectionCurrent(estimateSelectionRef, token)) {
      setSelectedEstimate(prev => prev && prev.id === est.id ? null : prev);
    } else {
      markEstimateDeleted?.(est.id);
    }
    setEstimateReconciliations(prev => (prev || []).filter(rec =>
      Number(rec?.baseEstimateId || 0) !== Number(est.id)
      && Number(rec?.nextEstimateId || 0) !== Number(est.id)
    ));
    notify('Черновик сметы удалён: ' + title, 'estimate');
    return true;
  };

  return {
    loadEstimateDetail,
    loadEstimateDetails,
    openEstimateDetail,
    estimateDiffBaseFor,
    buildEstimateDiffContent,
    openEstimateDiffPreview,
    openProjectEstimateDiffSummary,
    estimateReconciliationsForProject,
    openEstimateReconciliationPreview,
    createEstimateReconciliation,
    approveEstimateReconciliation,
    estimateChangeForComparisonRow,
    createEstimateChangeFromComparisonRow,
    includeChangesInNewEstimate,
    setEstimateStatusRemote,
    deleteEstimateRemote,
  };
};

export const archiveEstimateNotice = '?\n\nСтарая смета уйдёт в архив, изменения получат статус "Включено в новую смету" и не будут идти в КС отдельными строками.';
