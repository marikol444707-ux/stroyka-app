import { askText } from '../../utils/actionDialogs';
import { confirmAction } from '../../utils/actionDialogs';
import React from 'react';
import { aliasKey, ownedAliasesEnabled, saveOwnedAlias } from './ownedAliases';
import {
  canCreateInvoiceControlReviewTaskForUser,
  canCreateSupplyRequestFromControlForUser,
} from '../../utils/accessUtils';
import {
  invoiceControlMaterialName,
  invoiceControlNeedsReview,
  invoiceControlProjectName,
  invoiceControlReviewMarker,
  invoiceControlReviewReason,
  invoiceControlSupplyMarker,
  invoiceControlUnit,
  materialControlRowPackageKey,
  materialControlSupplyMarker,
  parseAiTaskPayload,
} from '../../utils/aiControlDescriptionUtils';
import {
  isActiveSupplyRequestStatus,
  materialControlRequestItems,
} from '../../utils/supplyUtils';
import {
  immutableStoredProjectOwner,
  uniqueStoredProjectForName,
} from '../estimates/projectEstimateOwnership';
import { formatRub } from '../../utils/formatMoney';

export const MATERIAL_CONTROL_REQUEST_SOURCE = 'estimate_material_control';

const nonNegativeInteger = value => (
  value !== null
  && value !== undefined
  && value !== ''
  && typeof value !== 'boolean'
  && Number.isInteger(Number(value))
  && Number(value) >= 0
);

const materialControlLineageSources = row => (row?.planDetails || [])
  .filter(detail => (
    detail?.sourceType === 'estimate_material'
    && detail?.includedInProcurement !== false
    && Number.isInteger(Number(detail?.estimateId))
    && Number(detail.estimateId) > 0
    && nonNegativeInteger(detail?.sectionIndex)
    && nonNegativeInteger(detail?.itemIndex)
  ))
  .map(detail => ({
    estimateId: Number(detail.estimateId),
    estimateName: detail.estimateName || '',
    sectionIndex: Number(detail.sectionIndex),
    itemIndex: Number(detail.itemIndex),
    sectionName: detail.sectionName || '',
    materialName: detail.materialName || row?.name || '',
    unit: detail.normalizedUnit || detail.unit || row?.unit || '',
    quantity: Number(detail.normalizedQty ?? detail.qty) || 0,
  }))
  .filter(source => source.materialName && source.unit && source.quantity > 0);

export const buildMaterialControlSupplyItem = (project, row, quantity) => {
  const owner = immutableStoredProjectOwner(project);
  if (!owner) return null;
  const workPackage = row?.workPackage || row?.packageName || 'Основная';
  return {
    materialName: row?.name || '',
    quantity: Number(quantity) || 0,
    unit: row?.unit || 'шт',
    workPackage,
    sourceType: MATERIAL_CONTROL_REQUEST_SOURCE,
    estimateLineage: {
      version: 2,
      companyId: owner.companyId,
      projectId: owner.projectId,
      projectName: owner.projectName,
      workPackage,
      sources: materialControlLineageSources(row),
    },
  };
};

export const materialControlRowCanCreateSupply = (row, toNumber = Number) => (
  !!row?.name
  && toNumber(row.toBuy) > 0
  && toNumber(row.invalidPlanCount) <= 0
  && !row.reviewRequired
  && row.procurementEligible !== false
  && row.planningSource === 'estimate'
  && materialControlLineageSources(row).length > 0
);

export const materialControlRequestOwner = (projects, projectOrName) => {
  if (projectOrName && typeof projectOrName === 'object') {
    return immutableStoredProjectOwner(projectOrName);
  }
  return immutableStoredProjectOwner(
    uniqueStoredProjectForName(projects, projectOrName)
  );
};

export function createMaterialControlActions({
  API,
  C,
  btnB,
  btnG,
  btnO,
  user,
  projects,
  materialAliases,
  materialAliasesError,
  invalidateOwnedAliases,
  reloadOwnedAliases,
  getOwnedAliasSnapshotToken,
  companyContext,
  setMaterialAliases,
  supplyRequests,
  aiTaskByMarker,
  setAiTasks,
  materialNameLookupKey,
  materialAliasCandidates,
  canonicalMaterialMeta,
  materialNameKey,
  warehouseInvoiceEstimateControl,
  openAiTaskAction,
  updateAiTask,
  hasActiveEstimator,
  notify,
  refreshData,
  fmtMeasure,
  toNum,
  _normalizeUnit,
  isLeadership,
}) {
  const currentUser = user || {};
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);

  const createMaterialAlias = async (projectOrName, aliasName, canonicalName, canonicalUnit = '') => {
    if (!aliasName || !canonicalName) return null;
    const owner = materialControlRequestOwner(projects, projectOrName);
    const projectName = typeof projectOrName === 'object' ? owner?.projectName : projectOrName;
    if (ownedAliasesEnabled()) {
      if (!owner || companyContext?.mode !== 'company' || Number(companyContext.selectedCompanyId) !== owner.companyId || materialAliasesError) {
        alert(materialAliasesError || 'Выберите точный объект и его компанию');
        return null;
      }
      const current = (materialAliases || []).filter(row => row.companyId === owner.companyId && row.projectId === owner.projectId
        && row.active !== false && aliasKey(row.aliasName) === aliasKey(aliasName));
      if (current.length > 1) {alert('Конфликт справочника. Обновите данные'); return null;}
      const release = invalidateOwnedAliases?.();
      try {
        const row = await saveOwnedAlias(API, {...owner, aliasName, canonicalName, canonicalUnit, expectedAliasId: current[0]?.id || null});
        return row;
      } catch (error) {alert(error.message); return null;}
      finally {release?.(); await reloadOwnedAliases?.();}
    }
    const res = await fetch(API + '/material-aliases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectName, aliasName, canonicalName, canonicalUnit, source: 'manual' })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.detail || 'Не удалось сохранить сопоставление материала');
      return null;
    }
    const row = await res.json();
    setMaterialAliases(prev => [row, ...(prev || []).filter(a => !(
      a.active !== false &&
      (a.projectName || '') === (row.projectName || '') &&
      materialNameLookupKey(a.aliasName) === materialNameLookupKey(row.aliasName)
    ))]);
    return row;
  };

  const acceptMaterialAliasTask = async (task) => {
    // AI suggestions are not proof of company/project ownership.
    if (ownedAliasesEnabled()) {openAiTaskAction(task); return;}
    const payload = parseAiTaskPayload(task);
    const suggestion = payload.aliasCandidate || null;
    if (!suggestion?.aliasName || !suggestion?.canonicalName) {
      openAiTaskAction(task);
      return;
    }
    const row = await createMaterialAlias(
      suggestion.projectName || payload.projectName || task.projectName || '',
      suggestion.aliasName,
      suggestion.canonicalName,
      suggestion.canonicalUnit || ''
    );
    if (row && task?.id) await updateAiTask(task.id, { status: 'Закрыто' });
  };

  const renderMaterialAliasControls = (projectOrName, row) => {
    if (!row?.isOutsideEstimate || !(isLeadershipUser || ['прораб', 'главный_инженер', 'сметчик', 'снабженец', 'кладовщик'].includes(currentUser.role))) return null;
    const project = typeof projectOrName === 'object'
      ? projectOrName
      : uniqueStoredProjectForName(projects, projectOrName);
    const projectName = project?.projectName || project?.name || '';
    if (!projectName) return null;
    const candidates = materialAliasCandidates(project, row);
    if (!candidates.length) return null;
    const aliasName = row.aliases?.[0] || row.name;
    return (
      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '5px' }}>
        <span style={{ color: C.textMuted, fontSize: '10px' }}>Привязать к смете:</span>
        {candidates.map(c => (
          <button
            key={c.key}
            onClick={async e => { e.stopPropagation(); await createMaterialAlias(project, aliasName, c.name, c.unit); }}
            style={{ ...btnG, padding: '2px 6px', fontSize: '10px', borderRadius: '6px' }}
            title={'Считать «' + aliasName + '» как «' + c.name + '»'}
          >
            {c.name}
          </button>
        ))}
      </div>
    );
  };

  const materialControlSupplyRequestExists = (projectOrName, row) => {
    const owner = materialControlRequestOwner(projects, projectOrName);
    if (!owner) return false;
    const projectName = owner.projectName;
    const marker = materialControlSupplyMarker(projectName, row);
    const rowKey = materialNameKey(row?.name);
    const unitKey = _normalizeUnit(row?.unit || '');
    const packageKey = materialControlRowPackageKey(row);
    return (supplyRequests || []).some(req => {
      if (
        (req.project || '') !== projectName
        || Number(req.companyId || req.company_id || 0) !== owner.companyId
        || !isActiveSupplyRequestStatus(req.status)
      ) return false;
      if (String(req.notes || '').includes(marker)) return true;
      return materialControlRequestItems(req).some(it =>
        materialNameKey(canonicalMaterialMeta(owner, it.materialName, it.unit).name) === rowKey &&
        (!unitKey || _normalizeUnit(it.unit || '') === unitKey) &&
        materialControlRowPackageKey(it) === packageKey
      );
    });
  };

  const snapshotToken = getOwnedAliasSnapshotToken?.();
  const aliasesUnavailable = () => ownedAliasesEnabled() && (materialAliasesError !== '' || companyContext?.mode !== 'company'
    || (getOwnedAliasSnapshotToken && (snapshotToken == null || snapshotToken !== getOwnedAliasSnapshotToken())));
  const canCreateSupplyRequestFromControl = () => !aliasesUnavailable() && canCreateSupplyRequestFromControlForUser(user);

  const invoiceControlSupplyRequestExists = (inv, ctrl, item = {}) => {
    const projectName = invoiceControlProjectName(inv, ctrl);
    const marker = invoiceControlSupplyMarker(projectName, inv, ctrl, item);
    const rowKey = materialNameKey(invoiceControlMaterialName(ctrl, item));
    const unitKey = _normalizeUnit(invoiceControlUnit(ctrl, item) || '');
    const packageKey = materialControlRowPackageKey(ctrl || item);
    return (supplyRequests || []).some(req => {
      if ((req.project || '') !== projectName || !isActiveSupplyRequestStatus(req.status)) return false;
      if (String(req.notes || '').includes(marker)) return true;
      return materialControlRequestItems(req).some(it =>
        materialNameKey(canonicalMaterialMeta(projectName, it.materialName, it.unit).name) === rowKey &&
        (!unitKey || _normalizeUnit(it.unit || '') === unitKey) &&
        materialControlRowPackageKey(it) === packageKey
      );
    });
  };

  const createSupplyRequestFromMaterialControl = async (projectOrName, row) => {
    if (aliasesUnavailable()) {alert('Сначала загрузите соответствия компании'); return;}
    const owner = materialControlRequestOwner(projects, projectOrName);
    if (!owner || !materialControlRowCanCreateSupply(row, toNum)) return;
    const projectName = owner.projectName;
    if (!canCreateSupplyRequestFromControl()) { alert('У вашей роли нет права создать заявку снабжения'); return; }
    if (materialControlSupplyRequestExists(owner, row) && !(await confirmAction('По этой позиции уже есть активная заявка. Создать ещё одну?'))) return;
    const qtyRaw = (await askText('Количество к заявке:', String(Number(toNum(row.toBuy).toFixed(4)))));
    if (qtyRaw === null) return;
    const qty = toNum(qtyRaw);
    if (qty <= 0) { alert('Количество должно быть больше 0'); return; }
    const unit = row.unit || 'шт';
    const rowPackage = row.workPackage || row.packageName || '';
    const marker = materialControlSupplyMarker(projectName, row);
    const planSourceCount = row.planSourceCount || (row.planDetails || []).length;
    const notes = [
      'Создано из контроля материалов: строка `Докупить`.',
      marker,
      'Объект: ' + projectName,
      rowPackage ? 'Пакет работ: ' + rowPackage : '',
      'Материал: ' + row.name,
      planSourceCount ? 'Сметных строк: ' + planSourceCount : '',
      (row.sections || []).length ? 'Разделы: ' + (row.sections || []).slice(0, 5).join('; ') : '',
      (row.workRefs || []).length ? 'Работы: ' + (row.workRefs || []).slice(0, 5).join('; ') : '',
      'План по смете: ' + fmtMeasure(row.planQty, unit),
      row.normPlanQty ? 'Норма по работам: ' + fmtMeasure(row.normPlanQty, unit) : '',
      row.controlPlanQty ? 'Контрольная потребность: ' + fmtMeasure(row.controlPlanQty, unit) : '',
      'Поставлено/перемещено: ' + fmtMeasure(row.supplied, unit),
      'В заявках и пути: ' + fmtMeasure(toNum(row.requested) + toNum(row.inTransit), unit),
      'Расчётная нехватка: ' + fmtMeasure(row.toBuy, unit),
    ].filter(Boolean).join('\n');
    const res = await fetch(API + '/supply-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        materialName: row.name,
        quantity: qty,
        unit,
        workPackage: rowPackage,
        requestSource: MATERIAL_CONTROL_REQUEST_SOURCE,
        items: [buildMaterialControlSupplyItem(owner, row, qty)],
        project: projectName,
        companyId: owner.companyId,
        projectId: owner.projectId,
        createdBy: currentUser.name || '',
        date: new Date().toISOString().split('T')[0],
        notes,
        category: '',
        urgency: row.toBuy > toNum(row.controlPlanQty || row.planQty) * 0.25 ? 'срочная' : 'обычная',
        requestedByRole: currentUser.role || '',
        requestedById: currentUser.id || null,
        selectedSuppliers: [],
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.detail || 'Не удалось создать заявку снабжения');
      return;
    }
    notify('Создана заявка снабжения: ' + row.name + ' — ' + fmtMeasure(qty, unit) + '. Поставщикам не отправлена: откройте «Снабжение» и нажмите «Запросить КП».', 'supply');
    await refreshData();
  };

  const createBatchSupplyRequestFromMaterialControl = async (projectOrName, rows = []) => {
    if (aliasesUnavailable()) {alert('Сначала загрузите соответствия компании'); return;}
    const owner = materialControlRequestOwner(projects, projectOrName);
    if (!owner) return;
    const projectName = owner.projectName;
    if (!canCreateSupplyRequestFromControl()) { alert('У вашей роли нет права создать заявку снабжения'); return; }
    const candidates = (rows || [])
      .filter(row => materialControlRowCanCreateSupply(row, toNum))
      .filter(row => !materialControlSupplyRequestExists(owner, row))
      .slice(0, 120);
    if (!candidates.length) { notify('По выбранному фильтру нет новых позиций к закупке', 'supply'); return; }
    const groups = candidates.reduce((acc, row) => {
      const pkg = String(row.workPackage || row.packageName || 'Основная').trim() || 'Основная';
      if (!acc[pkg]) acc[pkg] = [];
      acc[pkg].push(row);
      return acc;
    }, {});
    const groupNames = Object.keys(groups);
    if (!(await confirmAction('Создать ' + groupNames.length + ' заявк. снабжения на ' + candidates.length + ' позиций по текущему фильтру?'))) return;
    let createdItems = 0;
    for (const [requestPackage, groupRows] of Object.entries(groups)) {
      if (aliasesUnavailable()) {alert('Справочник изменился. Массовое создание остановлено; уже созданные заявки сохранены.'); return;}
      const items = groupRows.map(row => buildMaterialControlSupplyItem(
        owner,
        {...row, workPackage: requestPackage},
        Number(toNum(row.toBuy).toFixed(4)),
      ));
      const notes = [
        'Создано из контроля материалов: массовая заявка по текущему фильтру.',
        'Объект: ' + projectName,
        'Пакет работ: ' + requestPackage,
        'Позиций: ' + items.length,
        ...groupRows.map(row => materialControlSupplyMarker(projectName, row)),
        '',
        ...groupRows.slice(0, 40).map((row, idx) => {
          const unit = row.unit || 'шт';
          return (idx + 1) + '. ' + row.name + ' — докупить ' + fmtMeasure(row.toBuy, unit) + '; план ' + fmtMeasure(row.planQty, unit) + '; получено ' + fmtMeasure(row.supplied, unit);
        }),
        groupRows.length > 40 ? '...ещё ' + (groupRows.length - 40) + ' поз.' : ''
      ].filter(Boolean).join('\n');
      const res = await fetch(API + '/supply-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          materialName: items[0]?.materialName || 'Материалы по смете',
          quantity: items.length,
          unit: 'поз.',
          workPackage: requestPackage,
          requestSource: MATERIAL_CONTROL_REQUEST_SOURCE,
          items,
          project: projectName,
          companyId: owner.companyId,
          projectId: owner.projectId,
          createdBy: currentUser.name || '',
          date: new Date().toISOString().split('T')[0],
          notes,
          category: 'Материалы по смете',
          urgency: groupRows.some(row => toNum(row.toBuy) > toNum(row.controlPlanQty || row.planQty) * 0.25) ? 'срочная' : 'обычная',
          requestedByRole: currentUser.role || '',
          requestedById: currentUser.id || null,
          selectedSuppliers: [],
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert((data.detail || 'Не удалось создать массовую заявку снабжения') + ' · раздел ' + requestPackage);
        return;
      }
      createdItems += items.length;
    }
    notify('Создано заявок снабжения: ' + groupNames.length + ' · позиций ' + createdItems + '. Поставщикам не отправлено: в «Снабжении» выберите поставщиков через «Запросить КП».', 'supply');
    await refreshData();
  };

  const createSupplyRequestFromInvoiceControl = async (inv, ctrl, item = {}) => {
    if (aliasesUnavailable() || ctrl?.unavailable) {alert('Сначала загрузите соответствия компании'); return;}
    const projectName = invoiceControlProjectName(inv, ctrl);
    const materialName = invoiceControlMaterialName(ctrl, item);
    const qty = toNum(ctrl?.shortageQty);
    const unit = invoiceControlUnit(ctrl, item);
    const rowPackage = ctrl.workPackage || ctrl.packageName || item.workPackage || item.work_package || '';
    if (!projectName || !materialName || qty <= 0) return;
    if (!canCreateSupplyRequestFromControl()) { alert('У вашей роли нет права создать заявку снабжения'); return; }
    if (invoiceControlSupplyRequestExists(inv, ctrl, item)) { notify('По этой позиции уже есть активная заявка снабжения', 'supply'); return; }
    const marker = invoiceControlSupplyMarker(projectName, inv, ctrl, item);
    const planSourceCount = ctrl.planSourceCount || (ctrl.planDetails || []).length;
    const notes = [
      'Создано из сметного контроля накладной: остаток к закупке после прихода.',
      marker,
      'Объект: ' + projectName,
      rowPackage ? 'Пакет работ: ' + rowPackage : '',
      'Накладная: №' + (inv?.number || inv?.id || '') + ' от ' + (inv?.date || ''),
      'Материал: ' + materialName,
      planSourceCount ? 'Сметных строк: ' + planSourceCount : '',
      (ctrl.sectionsList || []).length ? 'Разделы: ' + (ctrl.sectionsList || []).slice(0, 5).join('; ') : '',
      (ctrl.workRefs || []).length ? 'Работы: ' + (ctrl.workRefs || []).slice(0, 5).join('; ') : '',
      'План по смете: ' + (ctrl.planText || '—'),
      'До накладной: ' + (ctrl.beforeText || '—'),
      'По накладной: ' + (ctrl.incomingText || fmtMeasure(ctrl.incomingQty, unit)),
      'После накладной: ' + (ctrl.afterText || '—'),
      'Докупить: ' + fmtMeasure(qty, unit),
    ].filter(Boolean).join('\n');
    const res = await fetch(API + '/supply-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        materialName,
        quantity: qty,
        unit,
        workPackage: rowPackage,
        items: [{ materialName, quantity: qty, unit, workPackage: rowPackage }],
        project: projectName,
        createdBy: currentUser.name || '',
        date: new Date().toISOString().split('T')[0],
        notes,
        category: '',
        urgency: qty > toNum(ctrl.planQty) * 0.25 ? 'срочная' : 'обычная',
        requestedByRole: currentUser.role || '',
        requestedById: currentUser.id || null,
        selectedSuppliers: [],
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.detail || 'Не удалось создать заявку снабжения');
      return;
    }
    notify('Создана заявка из накладной: ' + materialName + ' — ' + fmtMeasure(qty, unit) + '. Поставщикам не отправлена: откройте «Снабжение» и нажмите «Запросить КП».', 'supply');
    await refreshData();
  };

  const canCreateInvoiceControlReviewTask = () => canCreateInvoiceControlReviewTaskForUser(user);

  const invoiceControlReviewTaskExists = (inv, ctrl, item = {}) => {
    const projectName = invoiceControlProjectName(inv, ctrl);
    return !!aiTaskByMarker(invoiceControlReviewMarker(projectName, inv, ctrl, item));
  };

  const createInvoiceControlReviewTask = async (inv, ctrl, item = {}) => {
    if (aliasesUnavailable() || ctrl?.unavailable) {alert('Сначала загрузите соответствия компании'); return;}
    const projectName = invoiceControlProjectName(inv, ctrl);
    const materialName = invoiceControlMaterialName(ctrl, item);
    const unit = invoiceControlUnit(ctrl, item);
    if (!projectName || !materialName || !invoiceControlNeedsReview(ctrl)) return;
    if (!canCreateInvoiceControlReviewTask()) { alert('У вашей роли нет права создать задачу по сметному контролю'); return; }
    const marker = invoiceControlReviewMarker(projectName, inv, ctrl, item);
    const existingTask = aiTaskByMarker(marker);
    if (existingTask) { notify('Задача по этой строке уже есть в ИИ-контроле', 'ai'); return existingTask; }
    const reason = invoiceControlReviewReason(ctrl);
    const payload = {
      type: 'invoice_material_review',
      marker,
      dedupeKey: marker,
      projectName,
      invoiceId: inv?.id || null,
      invoiceNumber: inv?.number || '',
      invoiceDate: inv?.date || '',
      supplierName: inv?.supplierName || '',
      materialName,
      originalMaterialName: ctrl.name || item.name || '',
      status: ctrl.status || '',
      reason,
      quantity: toNum(ctrl.incomingQty || ctrl.quantity),
      unit,
      lineSum: toNum(ctrl.lineSum),
      planText: ctrl.planText || '',
      beforeText: ctrl.beforeText || '',
      afterText: ctrl.afterText || '',
      shortageText: ctrl.shortageText || '',
      overText: ctrl.overText || '',
      priceOverText: ctrl.priceOverText || '',
      planSourceCount: ctrl.planSourceCount || 0,
      sections: (ctrl.sectionsList || []).slice(0, 8),
      works: (ctrl.workRefs || []).slice(0, 8),
    };
    const description = [
      'Накладная создала сметное замечание по материалу.',
      'Причина: ' + reason + '.',
      'Объект: ' + projectName + '.',
      'Накладная: №' + (inv?.number || inv?.id || '') + ' от ' + (inv?.date || '') + ', поставщик: ' + (inv?.supplierName || '—') + '.',
      'Материал: ' + materialName + (ctrl.name && ctrl.name !== materialName ? ' (в накладной: ' + ctrl.name + ')' : '') + '.',
      payload.planSourceCount ? 'Сметная группа: ' + payload.planSourceCount + ' строк; разделы: ' + (payload.sections.join('; ') || '—') + '; работы: ' + (payload.works.join('; ') || '—') + '.' : '',
      'Количество по накладной: ' + fmtMeasure(payload.quantity, unit) + '. Сумма строки: ' + (payload.lineSum ? formatRub(payload.lineSum) : '—') + '.',
      'План: ' + (ctrl.planText || '—') + '. До: ' + (ctrl.beforeText || '—') + '. После: ' + (ctrl.afterText || '—') + '.',
      'Докупить: ' + (ctrl.shortageText || '—') + '. Сверх: ' + (ctrl.overText || '—') + '. Цена: ' + (ctrl.invoicePriceText || '—') + ' / ' + (ctrl.planPriceText || '—') + '.',
      'Что сделать: сметчику/директору решить, привязать материал к смете через alias, оформить допматериал/допработу или подтвердить закупку вне сметы. После решения бухгалтер видит основание расхода.',
    ].filter(Boolean).join('\n');
    const res = await fetch(API + '/ai-tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName,
        title: (ctrl.status === 'Вне сметы' ? 'Материал вне сметы: ' : 'Проверить материал накладной: ') + materialName,
        description,
        assignedRole: hasActiveEstimator() ? 'сметчик' : 'директор',
        status: 'Новое',
        actionLabel: 'Разобрать накладную',
        actionPayload: JSON.stringify(payload),
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(data.detail || 'Не удалось создать задачу');
      return;
    }
    setAiTasks(prev => {
      const list = prev || [];
      if (data?.id && list.some(t => Number(t.id) === Number(data.id))) return list.map(t => Number(t.id) === Number(data.id) ? data : t);
      return [data, ...list];
    });
    notify('Создана задача по накладной: ' + materialName, 'ai');
    return data;
  };

  const createInvoiceControlReviewTasksForInvoice = async (inv) => {
    if (aliasesUnavailable()) {alert('Сначала загрузите соответствия компании'); return;}
    if (!inv || invoiceControlProjectName(inv) === '' || !canCreateInvoiceControlReviewTask()) return 0;
    const rows = warehouseInvoiceEstimateControl(inv).filter(invoiceControlNeedsReview);
    let created = 0;
    for (const ctrl of rows) {
      if (aliasesUnavailable()) {alert('Справочник изменился. Обработка остановлена; уже созданные задачи сохранены.'); return created;}
      const materialName = invoiceControlMaterialName(ctrl, ctrl);
      if (!materialName || invoiceControlReviewTaskExists(inv, ctrl, ctrl)) continue;
      const task = await createInvoiceControlReviewTask(inv, ctrl, ctrl);
      if (task?.id) created += 1;
    }
    return created;
  };

  const renderInvoiceControlActions = (inv, ctrl, item = {}) => {
    if (!ctrl?.name) return null;
    const actions = [];
    if (toNum(ctrl.shortageQty) > 0 && canCreateSupplyRequestFromControl()) {
      const exists = invoiceControlSupplyRequestExists(inv, ctrl, item);
      actions.push(
        <button
          key="supply"
          onClick={e => { e.stopPropagation(); if (!exists) createSupplyRequestFromInvoiceControl(inv, ctrl, item); }}
          disabled={exists}
          style={{ ...(exists ? btnG : btnO), padding: '3px 7px', fontSize: '10px', opacity: exists ? 0.75 : 1 }}
          title={exists ? 'По этой позиции уже есть активная заявка' : 'Создать заявку снабжения на остаток к закупке'}
        >
          {exists ? 'Заявка есть' : 'Заявка'}
        </button>
      );
    }
    if (invoiceControlNeedsReview(ctrl) && canCreateInvoiceControlReviewTask()) {
      const exists = invoiceControlReviewTaskExists(inv, ctrl, item);
      actions.push(
        <button
          key="review"
          onClick={e => { e.stopPropagation(); if (!exists) createInvoiceControlReviewTask(inv, ctrl, item); }}
          disabled={exists}
          style={{ ...(exists ? btnG : btnB), padding: '3px 7px', fontSize: '10px', opacity: exists ? 0.75 : 1 }}
          title={exists ? 'Задача уже есть в ИИ-контроле' : 'Создать задачу сметчику/директору на разбор строки'}
        >
          {exists ? 'Задача есть' : 'Разбор'}
        </button>
      );
    }
    if (!actions.length) return null;
    return <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>{actions}</div>;
  };

  const renderMaterialSupplyAction = (projectOrName, row) => {
    const owner = materialControlRequestOwner(projects, projectOrName);
    if (!owner) return null;
    if (!materialControlRowCanCreateSupply(row, toNum) || !canCreateSupplyRequestFromControl()) return null;
    const exists = materialControlSupplyRequestExists(owner, row);
    return (
      <button
        onClick={e => { e.stopPropagation(); if (!exists) createSupplyRequestFromMaterialControl(owner, row); }}
        disabled={exists}
        style={{ ...(exists ? btnG : btnO), padding: '3px 7px', fontSize: '10px', marginTop: '5px', opacity: exists ? 0.75 : 1 }}
        title={exists ? 'По этой позиции уже есть активная заявка' : 'Создать заявку снабжения на недостачу'}
      >
        {exists ? 'Заявка есть' : 'Заявка'}
      </button>
    );
  };

  return {
    acceptMaterialAliasTask,
    canCreateInvoiceControlReviewTask,
    canCreateSupplyRequestFromControl,
    createBatchSupplyRequestFromMaterialControl,
    createInvoiceControlReviewTask,
    createInvoiceControlReviewTasksForInvoice,
    createMaterialAlias,
    createSupplyRequestFromInvoiceControl,
    createSupplyRequestFromMaterialControl,
    invoiceControlReviewTaskExists,
    invoiceControlSupplyRequestExists,
    materialControlSupplyRequestExists,
    renderInvoiceControlActions,
    renderMaterialAliasControls,
    renderMaterialSupplyAction,
  };
}
