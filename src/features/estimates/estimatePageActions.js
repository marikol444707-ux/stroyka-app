import {companyHeaders} from './documentImport';
import { confirmAction } from '../../utils/actionDialogs';
import { applyConfirmedEstimateStatuses, estimateMutationPayload, estimateSaveFailure, readEstimateMutationResponse } from './estimateSaveClient';
import { resolveEstimatePackage } from '../../utils/estimatePackage';
import {
  activeEstimateFromList,
  estimateInternalTotal,
  estimateItemInternalTotal,
  estimateItemInternalUnitPrice,
  normalizeImportedEstimateItem,
} from '../../utils/estimateUtils';

import { createEstimateChatActions } from './estimateChatActions';
import { createEstimateVersionActions } from './estimateVersionActions';
import { formatRub } from '../../utils/formatMoney';
import { canSeeEstimateContractMoney, canSeeEstimateInternalMoney, estimateRoleForContext } from './estimateAccess';

export const ESTIMATE_IMPORT_MAX_BYTES = 15 * 1024 * 1024;

const escapeHtmlText = (value) => String(value ?? '').replace(
  /[&<>"']/g,
  character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character],
);

export const buildEstimatePreviewHtml = ({
  estimate,
  estimateItemMaterialSum,
  estimateItemTotal,
  estimateItemInternalUnitPrice,
  estimateItemInternalTotal,
  estimateInternalTotal,
  estimateItemTypeMeta,
  normalizeEstimateItemType,
  estimateMeasurementBasisMeta,
  estimateMeasurementBasisOf,
  showContractMoney = true,
  showInternalMoney = false,
}) => {
  const sections = Array.isArray(estimate?.sections) ? estimate.sections : [];
  const items = sections.flatMap(section => section.items || []);
  const total = items.reduce((sum, item) => sum + estimateItemTotal(item), 0);
  const internalTotal = typeof estimateInternalTotal === 'function' ? estimateInternalTotal(estimate) : 0;
  const moneyHeaders = (showContractMoney ? '<th>Цена работ</th><th>Материалы</th><th>Сумма дог.</th>' : '')
    + (showInternalMoney ? '<th>Цена внутр.</th><th>Сумма внутр.</th>' : '');
  const colSpan = 6 + (showContractMoney ? 3 : 0) + (showInternalMoney ? 2 : 0);
  const rows = sections.flatMap(section => [
    `<tr><td colspan="${colSpan}"><b>${escapeHtmlText(section.name)}</b></td></tr>`,
    ...(section.items || []).map((item, index) => {
      const type = estimateItemTypeMeta(normalizeEstimateItemType(item, section.name));
      const basis = estimateMeasurementBasisMeta(estimateMeasurementBasisOf(item, section.name));
      const contractCells = showContractMoney
        ? `<td>${Number(item.priceWork || 0).toLocaleString()}</td>`
          + `<td>${Math.round(estimateItemMaterialSum(item)).toLocaleString()}</td>`
          + `<td>${Math.round(estimateItemTotal(item)).toLocaleString()}</td>`
        : '';
      const internalCells = showInternalMoney
        ? `<td>${Number(estimateItemInternalUnitPrice?.(item) || 0).toLocaleString()}</td>`
          + `<td>${Math.round(estimateItemInternalTotal?.(item) || 0).toLocaleString()}</td>`
        : '';
      return '<tr>'
        + `<td>${index + 1}</td>`
        + `<td>${escapeHtmlText(type.label)}</td>`
        + `<td>${escapeHtmlText(basis.label)}</td>`
        + `<td>${escapeHtmlText(item.name)}</td>`
        + `<td>${escapeHtmlText(item.unit)}</td>`
        + `<td>${escapeHtmlText(item.quantity)}</td>`
        + contractCells
        + internalCells
        + '</tr>';
    }),
  ]).join('');
  const totals = (showContractMoney ? `<tr><td colspan="${colSpan - 1}"><b>Договорная стоимость:</b></td><td><b>${formatRub(total)}</b></td></tr>` : '')
    + (showInternalMoney ? `<tr><td colspan="${colSpan - 1}"><b>Внутренняя стоимость:</b></td><td><b>${formatRub(internalTotal)}</b></td></tr>` : '');
  return `<h2>${escapeHtmlText(estimate?.name)}</h2>`
    + `<table><tr><th>N</th><th>Тип</th><th>Основание</th><th>Наименование</th><th>Ед.</th><th>Кол-во</th>${moneyHeaders}</tr>`
    + rows
    + totals
    + '</table>';
};

export const estimateHiddenWorksResultMessage = (data) => {
  let source = ' (по ключевым словам — ИИ был недоступен)';
  if (data?.method === 'local_ai_canary') {
    source = ' (определила локальная модель)';
  } else if (data?.method === 'ai') {
    source = ' (определил ИИ)';
  }
  return '🔒 Отмечено работ для АОСР: ' + data?.count + source;
};

export const estimateImportFileError = (file) => {
  const name = String(file?.name || '');
  if (!/\.(xlsx|xlsm)$/i.test(name)) {
    return 'Поддерживаются файлы .xlsx и .xlsm. Старый файл .xls сначала сохраните в Excel как .xlsx.';
  }
  if (Number(file?.size || 0) > ESTIMATE_IMPORT_MAX_BYTES) {
    return 'Файл сметы больше 15 МБ. Разделите его или загрузите как документ без импорта.';
  }
  return '';
};

export const estimateImportRequestError = (error) => {
  const raw = String(error?.message || error || '');
  if (/504|gateway time-?out/i.test(raw)) {
    return 'Сервер не успел разобрать Excel. Смета не сохранена. Повторите загрузку один раз; если ошибка повторится, сообщите название файла.';
  }
  return raw;
};

async function requestEstimateReview(fetchFn, API, prompt) {
  const validRows = (rows, fields) => Array.isArray(rows) && rows.every(row =>
    fields.every(field => typeof row?.[field] === 'string' && row[field].trim()));
  for (let attempt = 0; attempt < 2; attempt++) {
    const content = attempt ? prompt + '\nПредыдущий ответ неполный. Ответь короче, закрой оба массива и объект.' : prompt;
    const res = await fetchFn(API + '/ai-chat', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({messages: [{role: 'user', content}], jsonOnly: true}),
    });
    if (res.ok === false) break;
    const {response} = await res.json();
    if (typeof response !== 'string' || response.startsWith('Ошибка:')) continue;
    try {
      const report = JSON.parse(response.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, ''));
      if (validRows(report?.risks, ['where', 'problem']) && validRows(report?.actions, ['do', 'target'])) return report;
    } catch {
      // Never show a truncated model response as a completed report.
    }
  }
  throw new Error('Неполный анализ сметы');
}

export function createEstimatePageActions({
  API,
  ROLE_LABELS,
  aiMessages,
  autoReconcileEstimateChanges,
  buildEstimateDiffContent,
  contracts,
  createEstimateReconciliation,
  enrichEstimateMeasurementBasis,
  estimateDiffBaseFor,
  estimateItemMaterialSum,
  estimateItemTotal,
  estimateItemTypeMeta,
  estimateItemWorkSum,
  estimateChatActiveEstimateIdRef,
  estimateChatHistoryLoading,
  estimateChatHistoryLoadingRef,
  estimateChatInput,
  estimateChatLoading,
  estimateChatMessages,
  estimateChatRequestRef,
  estimateVersionRequestRef,
  estimateMeasurementBasisMeta,
  estimateMeasurementBasisOf,
  estimateQualityRows,
  executionPriceFillPercent,
  exportToExcel,
  estimatesList,
  isGlobalEstimateTemplate,
  isLeadership,
  canActivateEstimate,
  isEstimateWorkItem,
  loadEstimateDetails = async (estimates) => estimates,
  materials,
  newEstimate,
  nextEstimateVersionFor,
  normalizeEstimateImportSections,
  normalizeEstimateItemType,
  openEstimateDiffPreview,
  persistEstimate,
  beginEstimateSave,
  hasUnsavedEstimateChanges,
  projects,
  queueEstimateDiffReviewTask,
  queueEstimateNormReviewTask,
  queueEstimateQualityReviewTask,
  readApiResult,
  sameEstimateGroup,
  selectedEstimate,
  setAiInput,
  setAiLoading,
  setAiMessages,
  setEstimateChatHistoryLoading,
  setEstimateChatInput,
  setEstimateChatLoading,
  setEstimateChatMessages,
  setEstimateVersions,
  setEstimatesList,
  setEstimatesTab,
  setExecutionPriceFillPercent,
  setImportValidating,
  setImportValidationWarnings,
  setSelectedEstimate,
  setSelectedVersionsToCompare,
  setShowAiChat,
  setShowEstimateChat,
  setShowVersionHistory,
  setShowWorkAssignment,
  showPreview,
  staff,
  toNum,
  user,
  companyContext,
  fetchFn = fetch,
  alertFn = window.alert,
  confirmFn = confirmAction,
}) {
  const currentUser = user || {};
  const {
    clearEstimateChatHistory,
    handleOpenSelectedEstimateChat,
    sendEstimateChatMessage,
  } = createEstimateChatActions({
    API,
    alertFn,
    estimateChatActiveEstimateIdRef,
    estimateChatHistoryLoading,
    estimateChatHistoryLoadingRef,
    estimateChatInput,
    estimateChatLoading,
    estimateChatMessages,
    estimateChatRequestRef,
    fetchFn,
    readApiResult,
    selectedEstimate,
    setEstimateChatHistoryLoading,
    setEstimateChatInput,
    setEstimateChatLoading,
    setEstimateChatMessages,
    setShowEstimateChat,
  });
  const { handleOpenSelectedEstimateHistory } = createEstimateVersionActions({
    API,
    alertFn,
    estimateVersionRequestRef,
    fetchFn,
    readApiResult,
    selectedEstimate,
    setEstimateVersions,
    setSelectedVersionsToCompare,
    setShowVersionHistory,
  });
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const canActivateEstimateNow = typeof canActivateEstimate === 'function'
    ? canActivateEstimate()
    : (canActivateEstimate == null ? isLeadershipUser : Boolean(canActivateEstimate));
  const sendAiAssistantMessage = async (rawMessage, fallbackText = 'Ошибка соединения с ИИ.') => {
    const msg = String(rawMessage || '').trim();
    if (!msg) return;
    setAiInput('');
    setAiMessages(prev => [...prev, {role: 'user', content: msg}]);
    setAiLoading(true);
    try {
      const context = 'Данные системы: проектов ' + projects.length + ', сотрудников ' + staff.length + ', материалов на складе ' + (materials || []).length + ' позиций, договоров ' + contracts.length + '. Текущий пользователь: ' + (currentUser.name || '') + ' (' + (ROLE_LABELS[currentUser.role] || currentUser.role || '') + ').';
      const res = await fetchFn(API + '/ai-chat', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({messages: [...aiMessages, {role: 'user', content: context + ' Вопрос: ' + msg}]})});
      const data = await res.json();
      setAiMessages(prev => [...prev, {role: 'assistant', content: data.response || data.error || 'Ошибка ответа'}]);
    } catch (err) {
      setAiMessages(prev => [...prev, {role: 'assistant', content: fallbackText}]);
    }
    setAiLoading(false);
  };

  const handleEstimateImportFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const mapped = e.previewOnly && e.mappedData;
    const fileError = mapped ? '' : estimateImportFileError(file);
    if (fileError) {
      alertFn(fileError);
      e.target.value = '';
      return;
    }
    if (!newEstimate.projectId) {
      alertFn('Сначала выберите проект — без привязки смета не сохранится');
      e.target.value = '';
      return;
    }
    const fd = new FormData();
    fd.append('file', file);
    setImportValidating(true);
    try {
      const data = mapped || await readApiResult(await fetchFn(API + '/parse-smeta', {method: 'POST', body: fd}));
      if (data.error) throw new Error(data.error);
      if (!mapped && data.meta?.warning) alertFn(data.meta.warning);
      if (!Array.isArray(data.items) || !data.items.length) {
        throw new Error('В файле не найдены рабочие строки сметы. Если это ССР/сводный расчёт, загрузите его как документ, а рабочую смету импортируйте из ЛСР или СК.');
      }
      const sections = Object.create(null);
      // IDs are scoped to this estimate. Fractional random offsets on a millisecond
      // timestamp lose precision and can merge distinct lines in the journal.
      let nextRowId = Date.now();
      (data.items || []).forEach(item => {
        if (!sections[item.section]) {
          sections[item.section] = {id: nextRowId++, name: item.section, items: []};
        }
        const importedItem = normalizeImportedEstimateItem({
          id: nextRowId++,
          name: item.name,
          unit: item.unit,
          quantity: item.quantity,
          rawUnit: item.rawUnit || '',
          rawQuantity: item.rawQuantity,
          unitFactor: item.unitFactor || 1,
          quantityBase: item.quantityBase,
          quantityCoefficient: item.quantityCoefficient,
          quantityFinal: item.quantityFinal,
          baseUnitPrice: item.baseUnitPrice,
          costCoefficient: item.costCoefficient,
          baseTotal: item.baseTotal,
          costIndex: item.costIndex,
          currentTotal: item.currentTotal,
          lineTotalSource: item.lineTotalSource,
          sourceRow: item.sourceRow,
          sourceNumbered: item.sourceNumbered,
          total: item.total,
          sum: item.sum,
          amount: item.amount,
          lineTotal: item.lineTotal,
          totalSum: item.totalSum,
          totalWork: item.totalWork,
          totalMaterial: item.totalMaterial,
          priceWork: item.priceWork,
          priceMaterial: item.priceMaterial,
          sourceCode: item.sourceCode || item.obosn || '',
          workKey: item.workKey || '',
          workName: item.workName || '',
          workSourceCode: item.workSourceCode || '',
          parentWorkKey: item.parentWorkKey || '',
          parentWorkName: item.parentWorkName || '',
          parentWorkSourceCode: item.parentWorkSourceCode || '',
          resourceRole: item.resourceRole || '',
          isImported: true,
          itemType: item.type || '',
          importKind: item.importKind || '',
        }, item.section);
        sections[item.section].items.push(importedItem);
      });

      const projName = newEstimate.projectName || ((projects || []).find(p => p.id === Number(newEstimate.projectId))?.name || '');
      const fileName = file.name.replace(/\.(xlsx|xlsm|xml|gsfx|pdf|csv)$/i, '');
      const resolvedWorkPackage = resolveEstimatePackage(newEstimate.workPackage, fileName, newEstimate.name);
      const estimateStatus = !mapped && canActivateEstimateNow && !data.meta?.totalMismatch && !data.meta?.requiresReview ? (newEstimate.status || 'Активная') : 'Черновик';
      const estDraft = {
        projectId: newEstimate.projectId,
        projectName: projName,
        smetaType: newEstimate.smetaType || 'Заказчик',
        workPackage: resolvedWorkPackage,
      };
      const est = {
        id: Date.now(),
        ...(mapped ? {companyId:e.companyId || companyContext?.selectedCompanyId} : {}),
        name: fileName || newEstimate.name || 'Смета — ' + projName,
        projectId: newEstimate.projectId,
        projectName: projName,
        version: nextEstimateVersionFor(estDraft),
        smetaType: newEstimate.smetaType || 'Заказчик',
        workPackage: resolvedWorkPackage,
        status: estimateStatus,
        sections: enrichEstimateMeasurementBasis(Object.values(sections)),
      };
      const lineCount = Object.values(sections).reduce((sum, section) => sum + (section.items || []).length, 0);
      const draft = {est, data, sections, mapped:!!mapped, lineCount, sectionCount: Object.keys(sections).length};
      if (e?.previewOnly) {
        if (e.target) e.target.value = '';
        return draft;
      }
      return saveImportedEstimate(draft);
    } catch (err) {
      alertFn('Ошибка импорта: ' + err.message);
      return null;
    } finally {
      setImportValidating(false);
    }
  };

  const saveImportedEstimate = async ({est, data, sections, mapped}) => {
    try {
      const saved = await readApiResult(await fetchFn(API + '/estimates', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...companyHeaders(est.companyId)},
        body: JSON.stringify(est),
      }));
      if (!saved?.id) throw new Error('Сервер не вернул id сохранённой сметы');
      const estWithId = {...est, id: saved.id, revision: saved.revision, smetaType: est.smetaType || 'Заказчик', workPackage: est.workPackage, status: est.status};
      const diffBase = activeEstimateFromList((estimatesList || []).filter(e => (
        estWithId.status === 'Активная' &&
        !isGlobalEstimateTemplate(e) &&
        sameEstimateGroup(e, estWithId) &&
        e.status === 'Активная'
      )));
      let nextEstimates;
      setEstimatesList(previous => {
        nextEstimates = [...applyConfirmedEstimateStatuses(previous, estimatesList, saved.affectedEstimates), estWithId];
        return nextEstimates;
      });
      setSelectedEstimate(estWithId);
      setEstimatesTab('list');
      const qualityWarnings = estimateQualityRows(estWithId).map(row => ({
        type: 'качество',
        where: (row.sectionName || '') + ' / ' + (row.itemName || ''),
        message: row.status + ': ' + row.message,
        severity: row.severity === 'critical' ? 'критично' : row.severity === 'info' ? 'совет' : 'внимание',
      }));
      setImportValidationWarnings(qualityWarnings);
      const meta = data.meta || {};
      const mismatchText = meta.totalMismatch
        ? '\n\nВнимание: итог файла ' + formatRub(Number(meta.declaredTotal || 0)) + ', сумма разобранных строк ' + formatRub(Number(meta.parsedTotal || 0)) + '. Строки НЕ умножались общим коэффициентом, чтобы не ломать оплату мастерам. Нужно разобрать итоговый блок/индексы работ и материалов отдельно.'
        : '';
      const vatText = meta.vat
        ? '\nБез НДС ' + formatRub(meta.vat.netTotal) + '. НДС отдельной строкой ' + formatRub(meta.vat.vatAmount)
          + '. С НДС ' + formatRub(meta.vat.grossTotal) + '.'
        : '';
      if (mapped) {
        alertFn('Сохранён черновик. Позиций ' + data.count + '. Сверьте с оригиналом до активации.');
        return true;
      }
      alertFn('Импортировано ' + data.count + ' позиций. Результаты проверки появятся над сметой.' + vatText + mismatchText + (meta.requiresReview ? '\n' + meta.warning : ''));
      void (async () => {
        try {
          if (diffBase) {
            await createEstimateReconciliation(diffBase, estWithId, {silent: true});
            const [fullBase, fullNext] = await loadEstimateDetails([diffBase, estWithId]);
            await queueEstimateDiffReviewTask(fullBase || diffBase, fullNext || estWithId, 'Импорт сметы');
            await autoReconcileEstimateChanges(fullBase || diffBase, fullNext || estWithId, 'Импорт сметы');
          }
          await queueEstimateQualityReviewTask(estWithId, 'Импорт сметы');
          await queueEstimateNormReviewTask(estWithId, 'Импорт сметы', nextEstimates);
          const items = Object.values(sections).flatMap(s => (s.items || []).map(i => ({
            section: s.name,
            name: i.name,
            unit: i.unit,
            qty: Number(i.quantity || 0),
          })));
          const valPrompt = 'Проверь смету "' + est.name + '" на типовые проблемы при импорте из Гранд Сметы. Позиции:\n' + JSON.stringify(items, null, 1) + '\n\nИЩИ:\n- Забытые сопутствующие работы (например штукатурка без грунтовки)\n- Возможные дубликаты позиций\n- Подозрительно большие или маленькие объёмы\n- Странные единицы измерения\n\nОТВЕТЬ СТРОГО JSON:\n{"warnings":[{"type":"забыто|дубль|объём|единица|другое","where":"раздел или позиция","message":"что не так","severity":"критично|внимание|совет"}]}\nЕсли всё хорошо — пиши {"warnings":[]}. Только JSON.';
          const r = await fetchFn(API + '/ai-chat', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({messages: [{role: 'user', content: valPrompt}], jsonOnly: true}),
          });
          const d = await r.json();
          if (r.ok === false) {
            throw new Error(d.code === 'company_ai_disabled' || d.detail?.code === 'company_ai_disabled'
              ? 'ИИ выключен в настройках компании.' : 'Сервис проверки смет временно недоступен.');
          }
          const raw = String(d.response || '').trim();
          setImportValidationWarnings([...qualityWarnings, ...parseWarningResponse(raw)]);
        } catch (err) {
          setImportValidationWarnings(prev => [...(prev || []), {
            type: 'проверка',
            where: est.name,
            message: 'Смета сохранена, но фоновая проверка завершилась с ошибкой: ' + (err?.message || err),
            severity: 'внимание',
          }]);
        } finally {
          setImportValidating(false);
        }
      })();
    } catch (err) {
      setImportValidating(false);
      alertFn('Ошибка импорта: ' + estimateImportRequestError(err));
      return false;
    }
  };

  const handleEstimateAiAnalysis = async () => {
    let plMap = {};
    const proj = projects.find(p => p.id === Number(selectedEstimate.projectId));
    if (proj && proj.pricelistId) {
      try {
        const pli = await fetchFn(API + '/pricelists/' + proj.pricelistId + '/items').then(r => r.json());
        (pli || []).forEach(p => {
          const k = (p.name || '').toLowerCase().trim();
          if (k) plMap[k] = Number(p.price || 0);
        });
      } catch (e) {}
    }
    const allItems = (selectedEstimate.sections || []).flatMap(s => (s.items || []).map(i => {
      const work = Number(i.priceWork || 0);
      const mat = Number(i.priceMaterial || 0);
      const qty = Number(i.quantity || 0);
      const sum = estimateItemTotal(i);
      let plPrice = 0;
      let diff = 0;
      if (Object.keys(plMap).length) {
        const k = (i.name || '').toLowerCase().trim();
        plPrice = plMap[k] || 0;
        if (!plPrice) {
          const f = Object.keys(plMap).find(pk => pk.length > 5 && (k.includes(pk) || pk.includes(k)));
          if (f) plPrice = plMap[f];
        }
        const unitPrice = qty > 0 ? sum / qty : (work + mat);
        if (plPrice && unitPrice > 0) diff = Math.round((unitPrice / plPrice - 1) * 100);
      }
      return {section: s.name, name: i.name, unit: i.unit, qty, work, mat, sum, plPrice, diff};
    }));
    const total = allItems.reduce((s, i) => s + i.sum, 0);
    const top5 = [...allItems].sort((a, b) => b.sum - a.sum).slice(0, 5);
    const bySection = {};
    allItems.forEach(i => { bySection[i.section] = (bySection[i.section] || 0) + i.sum; });
    const shares = Object.entries(bySection).map(([n, s]) => ({name: n, sum: s, share: total > 0 ? Math.round(s / total * 100) : 0})).sort((a, b) => b.sum - a.sum);
    const fmt = n => Number(n || 0).toLocaleString('ru-RU');
    const prompt = 'Ты эксперт по строительным сметам. Анализируешь смету "' + selectedEstimate.name + '" на ' + fmt(total) + ' ₽.\n\n'
      + 'РАЗДЕЛЫ (' + shares.length + '):\n' + shares.map(s => '• ' + s.name + ': ' + fmt(s.sum) + ' ₽ (' + s.share + '%)').join('\n') + '\n\n'
      + 'ТОП-5 ДОРОГИХ ПОЗИЦИЙ:\n' + top5.map((i, n) => (n + 1) + '. [' + i.section + '] ' + i.name + ': ' + i.qty + ' ' + i.unit + ', ' + fmt(i.sum) + ' ₽ (' + (total > 0 ? Math.round(i.sum / total * 100) : 0) + '%)' + (i.plPrice ? ', прайс ' + fmt(i.plPrice) + '₽ → ' + (i.diff > 0 ? '+' : '') + i.diff + '%' : '')).join('\n') + '\n\n'
      + 'ВСЕ ПОЗИЦИИ:\n' + allItems.map(i => '- [' + i.section + '] ' + i.name + ' | ' + i.qty + ' ' + i.unit + ' | ' + fmt(i.sum) + '₽' + (i.plPrice ? ' (прайс ' + fmt(i.plPrice) + '₽, ' + (i.diff > 0 ? '+' : '') + i.diff + '%)' : '')).join('\n') + '\n\n'
      + 'Верни только JSON без markdown. Итоги, доли и названия разделов повторять не нужно. '
      + 'Укажи до 7 конкретных рисков (отклонения от прайса свыше 20%, дубли, странные объёмы), '
      + 'до 6 действий. Если данных нет, верни пустые массивы. По одной короткой фразе в каждом поле. '
      + 'Формат {"risks":[{"where":"позиция или раздел","problem":"что проверить"}],'
      + '"actions":[{"do":"что сделать","target":"позиция или раздел"}]}';
    const question = {role: 'user', content: 'Анализ сметы: ' + selectedEstimate.name};
    setShowAiChat(true);
    setAiMessages([question]);
    setAiLoading(true);
    // Amounts and shares come from the estimate, even when the provider fails.
    const lines = ['💰 Общая сумма: ' + fmt(total) + ' ₽', '', '🔝 ТОП ДОРОГИХ ПОЗИЦИЙ'];
    top5.forEach((item, index) => {
      const percent = total > 0 ? Math.round(item.sum / total * 100) : 0;
      lines.push((index + 1) + '. ' + item.name + ' [' + item.section + '] — ' + fmt(item.sum) + ' ₽ (' + percent + '%)');
    });
    lines.push('', '📊 ПО РАЗДЕЛАМ');
    shares.forEach((section, index) => {
      lines.push((index + 1) + '. ' + section.name + ' — ' + fmt(section.sum) + ' ₽ (' + section.share + '%)');
    });
    try {
      const report = await requestEstimateReview(fetchFn, API, prompt);
      lines.push('', '⚠️ РИСКИ');
      if (!report.risks.length) lines.push('ИИ не отметил рисков в переданных данных.');
      report.risks.forEach(r => lines.push('• ' + r.where + ' — ' + r.problem));
      if (report.actions.length) lines.push('', '🎯 ЧТО СДЕЛАТЬ');
      report.actions.forEach(a => lines.push('• ' + a.do + ' — ' + a.target));
    } catch {
      lines.push('', 'Показаны только расчёты по смете. Полный ответ ИИ не получен. Повторите анализ позже.');
    } finally {
      setAiMessages([question, {role: 'assistant', content: lines.join('\n')}]);
      setAiLoading(false);
    }
  };

  const handleDetectEstimateHiddenWorks = async () => {
    if (!selectedEstimate || !selectedEstimate.id) return;
    if (hasUnsavedEstimateChanges) {
      alertFn('Сначала сохраните локальные правки сметы и дождитесь подтверждения сохранения.');
      return;
    }
    if (!(await confirmFn('ИИ пройдёт по позициям сметы и отметит 🔒 работы, по которым нужно подготовить АОСР. Уже отмеченные вручную останутся. Продолжить?'))) return;
    const operation = beginEstimateSave?.(selectedEstimate);
    try {
      const res = await fetchFn(API + '/estimates/' + selectedEstimate.id + '/ai-detect-hidden', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(estimateMutationPayload(selectedEstimate))});
      const data = await readEstimateMutationResponse(res);
      if (operation && !operation.isCurrent()) return;
      const updated = {...selectedEstimate, sections: data.sections, revision: data.revision};
      if (operation) operation.finish({status: 'saved', revision: data.revision, estimate: updated});
      else setSelectedEstimate(updated);
      setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
      alertFn(estimateHiddenWorksResultMessage(data));
    } catch (e) {
      if (operation) operation.finish(estimateSaveFailure(e));
      else alertFn(e.message);
    }
  };

  const estimatePreviewRole = () => estimateRoleForContext(currentUser, companyContext);
  const handlePreviewSelectedEstimate = () => {
    if (!selectedEstimate) return;
    const previewRole = estimatePreviewRole();
    const html = buildEstimatePreviewHtml({
      estimate: selectedEstimate,
      estimateItemMaterialSum,
      estimateItemTotal,
      estimateItemInternalUnitPrice,
      estimateItemInternalTotal,
      estimateInternalTotal,
      estimateItemTypeMeta,
      normalizeEstimateItemType,
      estimateMeasurementBasisMeta,
      estimateMeasurementBasisOf,
      showContractMoney: canSeeEstimateContractMoney(previewRole),
      showInternalMoney: canSeeEstimateInternalMoney(previewRole),
    });
    showPreview(html, 'Смета');
  };

  const handleShowSelectedEstimateDiff = () => {
    const base = estimateDiffBaseFor(selectedEstimate);
    if (base) openEstimateDiffPreview(base, selectedEstimate, 'Сопоставительная ведомость');
  };

  const handleExportSelectedEstimate = () => {
    if (!selectedEstimate) return;
    const previewRole = estimatePreviewRole();
    const showContractMoney = canSeeEstimateContractMoney(previewRole);
    const showInternalMoney = canSeeEstimateInternalMoney(previewRole);
    exportToExcel((selectedEstimate.sections || []).flatMap(s => (s.items || []).map(i => {
      const row = {Раздел: s.name, Тип: estimateItemTypeMeta(normalizeEstimateItemType(i, s.name)).label, Основание: estimateMeasurementBasisMeta(estimateMeasurementBasisOf(i, s.name)).label, Наименование: i.name, Единица: i.unit, Количество: i.quantity};
      if (showContractMoney) {
        row['Цена работ'] = i.priceWork;
        row['Цена мат.'] = i.priceMaterial;
        row['Сумма дог.'] = estimateItemTotal(i);
      }
      if (showInternalMoney) {
        row['Цена внутр.'] = estimateItemInternalUnitPrice(i);
        row['Сумма внутр.'] = estimateItemInternalTotal(i);
      }
      return row;
    })), selectedEstimate.name);
  };

  const selectedEstimateExecutionPriceStats = () => {
    if (!selectedEstimate) return {workRows: 0, pricedRows: 0, emptyRows: 0};
    let workRows = 0;
    let pricedRows = 0;
    (selectedEstimate.sections || []).forEach(section => {
      (section.items || []).forEach(item => {
        if (!isEstimateWorkItem(item, section.name)) return;
        workRows += 1;
        if (estimateItemInternalUnitPrice(item) > 0) pricedRows += 1;
      });
    });
    return {workRows, pricedRows, emptyRows: Math.max(0, workRows - pricedRows)};
  };

  const estimateWorkCustomerUnitPrice = (item, sectionName) => {
    const qty = toNum(item.quantity);
    const lineWorkSum = estimateItemWorkSum({...item, sectionName});
    if (qty > 0 && lineWorkSum > 0) return lineWorkSum / qty;
    return toNum(item.priceWork || item.price || item.pricePerUnit);
  };

  const fillSelectedEstimateExecutionPrices = async (overwrite = false) => {
    if (!selectedEstimate?.id) return;
    const percent = Math.max(1, Math.min(100, toNum(executionPriceFillPercent) || 50));
    setExecutionPriceFillPercent(String(percent));
    let changed = 0;
    const sections = (selectedEstimate.sections || []).map(section => ({
      ...section,
      items: (section.items || []).map(item => {
        if (!isEstimateWorkItem(item, section.name)) return item;
        const hasPrice = estimateItemInternalUnitPrice(item) > 0;
        if (hasPrice && !overwrite) return item;
        const customerUnitPrice = estimateWorkCustomerUnitPrice(item, section.name);
        if (customerUnitPrice <= 0) return item;
        changed += 1;
        return {
          ...item,
          executionPricePerUnit: Math.round(customerUnitPrice * percent) / 100,
          executionPriceMode: 'percent_' + percent,
          executionPricePercent: percent,
        };
      }),
    }));
    if (!changed) {
      alertFn('Нет строк для заполнения: внутренние цены уже проставлены или нет цены заказчика.');
      return;
    }
    const updated = {...selectedEstimate, sections};
    setSelectedEstimate(updated);
    setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
    const result = await persistEstimate(updated);
    if (!result?.ok || result.stale || !result.isCurrent?.()) return;
    alertFn('Заполнено внутренних цен исполнителям: ' + changed + '. Каждую строку можно поправить вручную.');
  };

  const handleToggleSelectedEstimateTemplate = async () => {
    if (!selectedEstimate?.id) return;
    const operation = beginEstimateSave?.(selectedEstimate, {fullSnapshot: false});
    try {
      const res = await fetchFn(API + '/estimates/' + selectedEstimate.id + '/toggle-template', {
        method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(estimateMutationPayload(selectedEstimate)),
      });
      const data = await readEstimateMutationResponse(res);
      if (operation && !operation.isCurrent()) return;
      const updated = {...selectedEstimate, isTemplate: data.isTemplate, revision: data.revision};
      if (operation) operation.finish({status: 'saved', revision: data.revision, estimate: updated});
      else setSelectedEstimate(updated);
      setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
    } catch (error) {
      if (operation) operation.finish(estimateSaveFailure(error));
      else alertFn(error.message);
    }
  };

  const handleNormalizeSelectedEstimateImport = async () => {
    if (!selectedEstimate?.id) return;
    const normalizedSections = normalizeEstimateImportSections(selectedEstimate.sections || []);
    const updated = {...selectedEstimate, sections: normalizedSections};
    setSelectedEstimate(updated);
    setEstimatesList(prev => prev.map(e => e.id === updated.id ? updated : e));
    const result = await persistEstimate(updated);
    if (!result?.ok || result.stale || !result.isCurrent?.()) return;
    const qualityWarnings = estimateQualityRows(updated).map(row => ({
      type: 'качество',
      where: (row.sectionName || '') + ' / ' + (row.itemName || ''),
      message: row.status + ': ' + row.message,
      severity: row.severity === 'critical' ? 'критично' : row.severity === 'info' ? 'совет' : 'внимание',
    }));
    setImportValidationWarnings(qualityWarnings);
    await queueEstimateQualityReviewTask(result.estimate, 'Нормализация импорта сметы');
    if (!result.isCurrent()) return;
    alertFn('Импорт нормализован. Осталось замечаний: ' + qualityWarnings.length);
  };

  const handleOpenWorkAssignment = () => {
    if (!selectedEstimate) return;
    setShowWorkAssignment(true);
  };

  return {
    clearEstimateChatHistory,
    fillSelectedEstimateExecutionPrices,
    handleDetectEstimateHiddenWorks,
    handleEstimateAiAnalysis,
    handleEstimateImportFile,
    saveImportedEstimate,
    handleExportSelectedEstimate,
    handleNormalizeSelectedEstimateImport,
    handleOpenSelectedEstimateChat,
    handleOpenSelectedEstimateHistory,
    handleOpenWorkAssignment,
    handlePreviewSelectedEstimate,
    handleShowSelectedEstimateDiff,
    handleToggleSelectedEstimateTemplate,
    selectedEstimateExecutionPriceStats,
    sendAiAssistantMessage,
    sendEstimateChatMessage,
  };
}

export function parseWarningResponse(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Не удалось прочитать результат проверки.');
  const text = raw.slice(start, end + 1).replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[\]}])/g, part => part === ',' ? '' : part);
  try {
    const {warnings} = JSON.parse(text);
    if (Array.isArray(warnings) && warnings.every(row => row && typeof row.message === 'string')) return warnings;
  } catch {
    // A truncated reply cannot be turned into reliable findings.
  }
  throw new Error('Не удалось прочитать результат проверки.');
}
