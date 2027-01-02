import WarehouseProjectEmpty from './WarehouseProjectEmpty';
import useAsyncSubmit from '../hooks/useAsyncSubmit';
import SubmitButton from './common/SubmitButton';
import React from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Download,
  Search,
  Truck,
  X,
} from 'lucide-react';
import { API } from '../api';
import { createMaterialTransferForm } from '../features/warehouse/warehouseInitialForms';
import { RecordFocus } from '../features/navigation/RecordFocus';
import { positiveStoredId, uniqueStoredProjectForName } from '../features/estimates/projectEstimateOwnership';
import { isInvoiceLineIndex } from '../utils/warehouseInvoiceSource';
import { canReadWarehousePrices } from '../utils/accessUtils';
import { formatRub } from '../utils/formatMoney';
import { m29DisplayUnit } from '../utils/materialDocumentUtils';
import FormErrorNotice from './common/FormErrorNotice';

// Stock carries the project name. Only resolve it within visible projects,
// after verifying the selected material by company and ID.
function findStockRow(hit, materials, projects) {
  const id = positiveStoredId(hit?.id);
  if (!id) return null;
  const matches = (materials || []).filter(row =>
    positiveStoredId(row.id) === id && positiveStoredId(row.companyId ?? row.company_id) === hit.companyId);
  if (matches.length !== 1) return null;
  const row = matches[0];
  const project = uniqueStoredProjectForName(projects, row.project);
  if (!project || positiveStoredId(project.companyId) !== hit.companyId) return null;
  const projectId = row.projectId ?? row.project_id;
  if (projectId != null && positiveStoredId(projectId) !== positiveStoredId(project.id)) return null;
  return row;
}

export default function WarehouseObjectsPanel({
  C,
  card,
  inp,
  btnO,
  btnB,
  btnG,
  btnGr,
  tbl,
  tblH,
  tblC,
  badge,
  selectedWarehouseProject,
  setSelectedWarehouseProject,
  visibleActiveProjects,
  warehouseProjectsStatus,
  projects,
  materials,
  materialsPage = {},
  loadMaterialsPage,
  isLeadership,
  user,
  companyContext,
  refreshData,
  setMaterialTransfers,
  setNewTransfer,
  setShowTransferForm,
  exportToExcel,
  renderMaterialReconciliationPanel,
  showTransferForm,
  newTransfer,
  supplyRequests,
  _normalizeUnit,
  convertUnits,
  getProjectWorkPackageOptions,
  setMaterials,
  notify,
  isMobile = false,
}) {
  const [visibleObjectRows, setVisibleObjectRows] = React.useState(60);
  const [visibleTransferRows, setVisibleTransferRows] = React.useState(40);
  const [objectMaterialSearch, setObjectMaterialSearch] = React.useState('');
  const [transferMaterialSearch, setTransferMaterialSearch] = React.useState('');
  const [manualTransferPackageEdit, setManualTransferPackageEdit] = React.useState(false);
  const [transferError, setTransferError] = React.useState('');
  const deferredObjectMaterialSearch = React.useDeferredValue(objectMaterialSearch);
  const deferredTransferMaterialSearch = React.useDeferredValue(transferMaterialSearch);
  const useCompactRows = isMobile || (typeof window !== 'undefined' && window.innerWidth <= 1100);
  const currentUser = user || {};
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const showMoney = canReadWarehousePrices(companyContext?.selectedCompany?.role || user?.role);
  const canDeleteProjectMaterial = currentUser.role === 'директор';
  const materialsByProject = React.useMemo(() => {
    const grouped = new Map();
    (materials || []).forEach(material => {
      const projectName = material.project || '';
      if (!grouped.has(projectName)) grouped.set(projectName, []);
      grouped.get(projectName).push(material);
    });
    return grouped;
  }, [materials]);
  const projectMaterials = React.useCallback(
    projectName => materialsByProject.get(projectName) || [],
    [materialsByProject],
  );
  const visibleWarehouseProjects = React.useMemo(
    () => visibleActiveProjects(projects),
    [visibleActiveProjects, projects],
  );
  const [showTransferHint, setShowTransferHint] = React.useState(false);
  const [intent, clearIntent] = React.useContext(RecordFocus);
  const [pin, setPin] = React.useState(null);
  const targetRef = React.useRef(null);
  const requestedPin = React.useRef(null);
  const activePin = !intent && pin && pin.userId === user?.id && companyContext?.mode === 'company'
    && pin.companyId === positiveStoredId(companyContext.selectedCompanyId) ? pin : null;
  const target = activePin && !companyContext.loading && !companyContext.error
    ? findStockRow(activePin, materials, visibleWarehouseProjects) : null;
  React.useLayoutEffect(() => {
    if (intent?.recordType === 'warehouse_transfer_notice') {
      clearIntent?.(null);
      setShowTransferHint(Boolean(showTransferForm));
      return;
    }
    if (intent?.recordType !== 'material') {
      if (pin && !activePin) setPin(null);
      return;
    }
    clearIntent?.(null);
    if (!showTransferForm) {
      setPin(intent);
      setObjectMaterialSearch('');
    }
  }, [intent, clearIntent, showTransferForm, pin, activePin]);
  React.useLayoutEffect(() => {
    if (!activePin || deferredObjectMaterialSearch || showTransferForm) return;
    if (target?.project && target.project !== selectedWarehouseProject) {
      setSelectedWarehouseProject(target.project);
      return;
    }
    targetRef.current?.focus({preventScroll:true});
    targetRef.current?.scrollIntoView?.({block:'center'});
  }, [activePin, target?.project, selectedWarehouseProject, setSelectedWarehouseProject, useCompactRows, deferredObjectMaterialSearch, showTransferForm]);

  // A server search hit can precede its stock page. The subtitle is only a
  // query hint. Display still requires the exact company, ID and visible project.
  React.useEffect(() => {
    if (!activePin || target || showTransferForm || companyContext.loading || companyContext.error
        || requestedPin.current === activePin || typeof loadMaterialsPage !== 'function') return;
    const id = positiveStoredId(activePin.id);
    const search = typeof activePin.title === 'string' ? activePin.title.trim() : '';
    if (!id || !search || (materials || []).some(row => positiveStoredId(row.id) === id)) return;
    const project = uniqueStoredProjectForName(visibleWarehouseProjects, activePin.projectHint);
    if (!project || positiveStoredId(project.companyId) !== activePin.companyId) return;
    requestedPin.current = activePin;
    loadMaterialsPage({projectName:project.name, search, offset:0});
  }, [activePin, target, showTransferForm, companyContext, materials, visibleWarehouseProjects, loadMaterialsPage]);

  const selectedMaterialControlProject = React.useMemo(() => {
    return uniqueStoredProjectForName(visibleWarehouseProjects, selectedWarehouseProject);
  }, [selectedWarehouseProject, visibleWarehouseProjects]);
  const projectId = selectedMaterialControlProject?.id;
  const transferCompany = Number(selectedMaterialControlProject?.companyId);
  const writableCompany = transferCompany > 0 && (!companyContext || (
    companyContext.mode === 'company' && Number(companyContext.selectedCompanyId) === transferCompany &&
    !companyContext.loading && !companyContext.readOnly && !companyContext.error
  ));
  const recipientScope = showTransferForm && projectId && writableCompany
    ? JSON.stringify([selectedMaterialControlProject.companyId, projectId, user?.id, user?.role]) : '';
  const activeTransfer = React.useRef(null);
  const [uncertain, setUncertain] = React.useState(false);
  React.useLayoutEffect(() => {
    activeTransfer.current = {scope: recipientScope};
    setTransferError('');
    setUncertain(false);
    return () => { activeTransfer.current = null; };
  }, [recipientScope]);
  const [recipientList, setRecipientList] = React.useState(null);
  React.useEffect(() => {
    setRecipientList(null);
    if (!recipientScope) return undefined;
    let active = true;
    fetch(API + '/material-transfers/recipients?project_id=' + encodeURIComponent(projectId), {
      headers: {'X-Company-Id': String(transferCompany), 'X-Company-Mode':'company'},
    })
      .then(async response => {
        const rows = await response.json();
        if (!response.ok || !Array.isArray(rows)) throw new Error('recipients');
        if (active) setRecipientList({scope: recipientScope, rows});
      })
      .catch(() => {
        if (active) setRecipientList({scope: recipientScope, rows: [], failed: true});
      });
    return () => { active = false; };
  }, [recipientScope, projectId, transferCompany]);
  const loaded = recipientList?.scope === recipientScope;
  const recipients = loaded ? recipientList.rows : [];
  const recipient = recipients.find(row => String(row.userId) === String(newTransfer?.toUserId)
    && row.name === newTransfer?.toPerson && row.role === newTransfer?.toPersonRole);
  const projectStockSummaries = React.useMemo(() => {
    const summaries = new Map();
    visibleWarehouseProjects.forEach(project => {
      const projectRows = projectMaterials(project.name);
      const total = projectRows.reduce((sum, material) => (
        sum + Number(material.price || 0) * Number(material.quantity || 0)
      ), 0);
      summaries.set(project.name, { count: projectRows.length, total });
    });
    return summaries;
  }, [projectMaterials, visibleWarehouseProjects]);
  const transferSourceMaterials = React.useMemo(
    () => projectMaterials(selectedWarehouseProject).filter(material =>
      Number(material.companyId ?? material.company_id) === transferCompany),
    [projectMaterials, selectedWarehouseProject, transferCompany],
  );
  const toNum = value => {
    const parsed = Number(String(value ?? '').replace(',', '.').replace(/\s+/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const transferStockKey = item => [
    item.materialName || item.name || '',
    item.workPackage || item.work_package || '',
    item.unit || '',
  ].join('|||');
  const hasInvoiceSource = item => item.invoiceId != null && isInvoiceLineIndex(item.invoiceLineIndex);
  const transferItemKey = item => hasInvoiceSource(item)
    ? JSON.stringify(['invoice', String(item.invoiceId), item.invoiceLineIndex]) : transferStockKey(item);
  const transferSourceLabel = item => hasInvoiceSource(item)
    ? ` · накладная № ${item.invoiceNumber || item.invoiceId} · строка ${item.invoiceLineIndex + 1}` : '';
  const normalizeTransferItems = React.useCallback((items = []) => (
    (Array.isArray(items) ? items : [])
      .map(item => ({
        materialName: item.materialName || item.name || '',
        quantity: item.quantity ?? '',
        unit: item.unit || 'шт',
        workPackage: item.workPackage || item.work_package || '',
        invoiceId: item.invoiceId || item.invoice_id || null,
        invoiceLineKey: item.invoiceLineKey || item.invoice_line_key || '',
        invoiceLineIndex: item.invoiceLineIndex ?? item.invoice_line_index ?? null,
        invoiceNumber: item.invoiceNumber || item.invoice_number || '',
      }))
      .filter(item => item.materialName)
  ), []);
  const transferItemsFromState = React.useCallback((transfer = {}) => {
    const explicitItems = Array.isArray(transfer.items) ? transfer.items : [];
    const cleaned = explicitItems
      .map(item => ({
        materialName: item.materialName || item.name || '',
        quantity: item.quantity ?? '',
        unit: item.unit || 'шт',
        workPackage: item.workPackage || item.work_package || '',
        invoiceId: item.invoiceId || item.invoice_id || null,
        invoiceLineKey: item.invoiceLineKey || item.invoice_line_key || '',
        invoiceLineIndex: item.invoiceLineIndex ?? item.invoice_line_index ?? null,
        invoiceNumber: item.invoiceNumber || item.invoice_number || '',
      }))
      .filter(item => item.materialName);
    if (cleaned.length > 0) return cleaned;
    if (!transfer.materialName) return [];
    return [{
      materialName: transfer.materialName,
      quantity: transfer.quantity,
      unit: transfer.unit || 'шт',
      workPackage: transfer.workPackage || '',
      invoiceId: transfer.invoiceId || transfer.invoice_id || null,
      invoiceLineKey: transfer.invoiceLineKey || transfer.invoice_line_key || '',
      invoiceLineIndex: transfer.invoiceLineIndex ?? transfer.invoice_line_index ?? null,
      invoiceNumber: transfer.invoiceNumber || transfer.invoice_number || '',
    }];
  }, []);
  const selectedTransferItems = React.useMemo(() => transferItemsFromState(newTransfer), [newTransfer, transferItemsFromState]);
  const updateTransferItems = React.useCallback((itemsOrUpdater) => {
    setNewTransfer(prev => {
      const currentItems = transferItemsFromState(prev);
      const nextItemsRaw = typeof itemsOrUpdater === 'function' ? itemsOrUpdater(currentItems) : itemsOrUpdater;
      const normalizedItems = normalizeTransferItems(nextItemsRaw);
      const first = normalizedItems[0] || {materialName: '', quantity: '', unit: 'шт', workPackage: ''};
      return {
        ...prev,
        items: normalizedItems,
        materialName: first.materialName,
        quantity: first.quantity,
        unit: first.unit || 'шт',
        workPackage: normalizedItems.length === 1 ? (first.workPackage || '') : '',
      };
    });
  }, [normalizeTransferItems, setNewTransfer, transferItemsFromState]);
  const transferPackageOptions = selectedWarehouseProject
    ? (getProjectWorkPackageOptions
      ? getProjectWorkPackageOptions(selectedWarehouseProject)
      : [...new Set(transferSourceMaterials.map(material => material.workPackage || material.work_package || '').filter(Boolean))])
    : [];
  const stockForTransferItem = item => transferSourceMaterials.find(material =>
    transferStockKey(material) === transferStockKey(item)
  );
  // All source lines drawing from the same physical stock share one limit.
  const requestedByStock = new Map();
  selectedTransferItems.forEach(item => {
    const stock = stockForTransferItem(item);
    requestedByStock.set(stock, (requestedByStock.get(stock) || 0) + toNum(item.quantity));
  });
  const overStockForItem = item => {
    const stock = stockForTransferItem(item);
    return (requestedByStock.get(stock) || 0) > toNum(stock?.quantity);
  };
  const transferNeedsPackage = ['мастер', 'бригадир', 'субподрядчик'].includes((newTransfer.toPersonRole || '').toLowerCase());
  const transferMissingPackage = transferNeedsPackage && selectedTransferItems.some(item => !(item.workPackage || '').trim());
  const transferOverStock = selectedTransferItems.some(overStockForItem);
  const canSaveObjectTransfer = !!recipientScope && !uncertain && selectedTransferItems.length > 0 &&
    selectedTransferItems.every(item => toNum(item.quantity) > 0) &&
    !!recipient &&
    !transferMissingPackage &&
    !transferOverStock;
  const {submit: sendTransfer, pending: sending, error: submissionError} = useAsyncSubmit(async () => {
    if (!canSaveObjectTransfer) return;
    setTransferError('');
    const batch = activeTransfer.current;
    const current = () => batch?.scope === recipientScope && activeTransfer.current === batch;
    for (const [index, item] of selectedTransferItems.entries()) {
      if (!current()) return;
      const data = {
        ...newTransfer, items: undefined, ...item, quantity:toNum(item.quantity), companyId:transferCompany,
        projectId, toUserId: recipient.userId, toPerson: recipient.name, toPersonRole: recipient.role,
        fromLocation: selectedWarehouseProject, projectName: selectedWarehouseProject,
        createdBy: currentUser.name || '',
      };
      let response, saved;
      try {
        response = await fetch(API + '/material-transfers', {
          method: 'POST',
          headers: {'Content-Type':'application/json','X-Company-Id':String(transferCompany),'X-Company-Mode':'company'},
          body: JSON.stringify(data),
        });
        saved = await response.json();
      } catch {
        // An interrupted response may follow a committed transfer.
      }
      if (!current()) return;
      if (!response?.ok || saved?.ok !== true || saved.error || saved.detail ||
          !Number.isSafeInteger(saved.id) || saved.id < 1) {
        const refused = [400, 401, 403, 404, 409, 422].includes(response?.status);
        const reason = saved?.detail || saved?.error;
        const progress = index ? 'Уже передано позиций: ' + index + '. ' : '';
        setUncertain(!refused);
        setTransferError(progress + '«' + item.materialName + '». ' +
          (typeof reason === 'string' && reason ? reason : 'Нет подтверждения передачи.') +
          (refused ? '' : ' Проверьте историю склада перед повтором.'));
        return;
      }
      // Commit each confirmed line locally before attempting the next one.
      const stock = stockForTransferItem(item);
      setMaterialTransfers(prev => [{...data, id:saved.id, companyId:transferCompany, signed:false}, ...prev]);
      setMaterials(prev => prev.map(material => (
        material.id === stock.id && Number(material.companyId ?? material.company_id) === transferCompany &&
        material.project === selectedWarehouseProject && transferStockKey(material) === transferStockKey(item)
      ) ? {...material, quantity:toNum(material.quantity) - toNum(item.quantity)} : material));
      updateTransferItems(selectedTransferItems.slice(index + 1));
    }
    setShowTransferForm(false);
    setNewTransfer(createMaterialTransferForm({items:[],fromLocation:selectedWarehouseProject}));
    notify('Передано материалов: ' + selectedTransferItems.length + ' → ' + newTransfer.toPerson, 'material');
  });
  React.useEffect(() => {
    setVisibleObjectRows(useCompactRows ? 60 : 180);
  }, [useCompactRows, selectedWarehouseProject]);
  React.useEffect(() => {
    setObjectMaterialSearch('');
  }, [selectedWarehouseProject]);
  React.useEffect(() => {
    if (!selectedWarehouseProject || typeof loadMaterialsPage !== 'function') return undefined;
    const search = objectMaterialSearch.trim();
    const timer = setTimeout(() => {
      loadMaterialsPage({projectName: selectedWarehouseProject, search, offset: 0});
      setVisibleObjectRows(useCompactRows ? 60 : 180);
    }, search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [selectedWarehouseProject, objectMaterialSearch, loadMaterialsPage, useCompactRows]);
  React.useEffect(() => {
    setVisibleTransferRows(useCompactRows ? 40 : 100);
  }, [useCompactRows, selectedWarehouseProject, showTransferForm, transferMaterialSearch]);
  React.useEffect(() => {
    if (!showTransferForm) {
      setShowTransferHint(false);
      setManualTransferPackageEdit(false);
      setTransferMaterialSearch('');
    }
  }, [showTransferForm]);
  const selectedProjectMaterials = React.useMemo(
    () => projectMaterials(selectedWarehouseProject),
    [projectMaterials, selectedWarehouseProject],
  );
  const normalizedObjectSearch = deferredObjectMaterialSearch.trim().toLowerCase();
  const filteredProjectMaterials = React.useMemo(() => (
    normalizedObjectSearch
      ? selectedProjectMaterials.filter(material => [
        material.name,
        material.category,
        material.unit,
        material.workPackage,
        material.work_package,
      ].some(value => String(value || '').toLowerCase().includes(normalizedObjectSearch)))
      : selectedProjectMaterials
  ), [normalizedObjectSearch, selectedProjectMaterials]);
  const pinned = target && target.project === selectedWarehouseProject && !normalizedObjectSearch ? target : null;
  // Bring a match beyond the visible page into view without rendering the whole stock list.
  const displayedProjectMaterials = pinned
    ? [pinned, ...filteredProjectMaterials.filter(row => row !== pinned).slice(0, visibleObjectRows - 1)]
    : filteredProjectMaterials.slice(0, visibleObjectRows);
  const rowFocus = material => material === pinned ? {ref:targetRef, tabIndex:-1} : {};
  const rowOutline = material => material === pinned ? '2px solid ' + (C.accent || '#06715c') : undefined;
  const hiddenProjectMaterials = Math.max(0, filteredProjectMaterials.length - displayedProjectMaterials.length);
  const objectRowsStep = useCompactRows ? 60 : 180;
  const transferRowsStep = useCompactRows ? 40 : 100;
  const normalizedTransferSearch = deferredTransferMaterialSearch.trim().toLowerCase();
  const filteredTransferSourceMaterials = React.useMemo(() => (
    normalizedTransferSearch
      ? transferSourceMaterials.filter(material => [
        material.name,
        material.category,
        material.unit,
        material.workPackage,
        material.work_package,
      ].some(value => String(value || '').toLowerCase().includes(normalizedTransferSearch)))
      : transferSourceMaterials
  ), [normalizedTransferSearch, transferSourceMaterials]);
  const displayedTransferSourceMaterials = filteredTransferSourceMaterials.slice(0, visibleTransferRows);
  const hiddenTransferMaterials = Math.max(0, filteredTransferSourceMaterials.length - displayedTransferSourceMaterials.length);
  const materialsQueryMatches = materialsPage.projectName === (selectedWarehouseProject || '') && (materialsPage.search || '') === objectMaterialSearch.trim();
  const canLoadMoreFromServer = !!selectedWarehouseProject && typeof loadMaterialsPage === 'function' && materialsQueryMatches && materialsPage.hasMore;
  const loadNextProjectMaterials = () => {
    if (!canLoadMoreFromServer) return;
    loadMaterialsPage({
      projectName: selectedWarehouseProject,
      search: objectMaterialSearch.trim(),
      offset: filteredProjectMaterials.length,
    });
    setVisibleObjectRows(limit => limit + objectRowsStep);
  };

  return (
    <div>
      {activePin && !target && (
        <p role="status" tabIndex={-1} ref={targetRef}>
          {materialsPage.loading || companyContext.loading ? 'Загружаем остатки…'
            : 'Позиция не найдена в доступных остатках. Выберите объект или обновите склад.'}
        </p>
      )}
      {!selectedWarehouseProject ? (
        <div>
          <h3 style={{ color: C.text, marginBottom: '15px', fontSize: '15px', fontWeight: '700' }}>Материалы по объектам</h3>
          {!visibleWarehouseProjects.length && <WarehouseProjectEmpty {...{companyContext, refreshData, C, btnG, warehouseProjectsStatus}} />}
          {visibleWarehouseProjects.map(project => {
            const summary = projectStockSummaries.get(project.name) || { count: 0, total: 0 };
            return (
              <div
                key={project.id}
                style={{ ...card, padding: '16px', marginBottom: '10px', cursor: 'pointer', display: 'flex', flexDirection: useCompactRows ? 'column' : 'row', justifyContent: 'space-between', alignItems: useCompactRows ? 'stretch' : 'center', gap: '10px', minWidth: 0, overflow: 'hidden' }}
                onClick={() => { setPin(null); setSelectedWarehouseProject(project.name); }}
              >
                <div style={{ minWidth: 0 }}>
                  <b style={{ display: 'block', color: C.text, fontSize: '14px', lineHeight: 1.25, overflowWrap: 'anywhere' }}>{project.name}</b>
                  <p style={{ color: C.textSec, margin: '3px 0', fontSize: '12px', overflowWrap: 'anywhere' }}>{summary.count + ' загруж. позиций' + (showMoney ? ' · ' + formatRub(summary.total) : '')}</p>
                </div>
                <ChevronRight size={18} color={C.textMuted} style={{ alignSelf: useCompactRows ? 'flex-end' : 'center', flex: '0 0 auto' }} />
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', minWidth: 0 }}>
            <button onClick={() => { setPin(null); setSelectedWarehouseProject(null); }} style={btnG}>
              <ArrowLeft size={14} />
              Назад
            </button>
            <h3 style={{ color: C.text, margin: 0, fontSize: '15px', fontWeight: '700', minWidth: 0, overflowWrap: 'anywhere', flex: '1 1 220px' }}>{selectedWarehouseProject}</h3>
          </div>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '15px', flexWrap: 'wrap' }}>
            {(isLeadershipUser || currentUser.role === 'прораб' || currentUser.role === 'кладовщик') && (
              <button
                onClick={() => {
                  setNewTransfer(createMaterialTransferForm({
                    items: [],
                    fromLocation: selectedWarehouseProject,
                  }));
                  setShowTransferForm(true);
                }}
                style={btnGr}
              >
                <Truck size={14} />
                Передать мастеру
              </button>
            )}
            <button
              onClick={() => exportToExcel(
                selectedProjectMaterials.map(material => ({
                  Наименование: material.name,
                  Пакет: material.workPackage || material.work_package || '',
                  Единица: m29DisplayUnit(material.name, material.unit),
                  Количество: material.quantity,
                  ...(showMoney ? {Цена: material.price,
                  Сумма: Number(material.quantity || 0) * Number(material.price || 0)} : {}),
                  Проект: material.project,
                })),
                'Склад_' + selectedWarehouseProject,
              )}
              style={btnG}
            >
              <Download size={14} />
              Excel
            </button>
          </div>
          <div style={{ position: 'relative', marginBottom: '12px' }}>
            <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
            <input
              value={objectMaterialSearch}
              onChange={event => { setPin(null); setObjectMaterialSearch(event.target.value); }}
              placeholder="Поиск по складу объекта: материал, пакет, категория"
              style={{ ...inp, marginBottom: 0, paddingLeft: 34, width: '100%', boxSizing: 'border-box' }}
            />
            {(materialsPage.loading || materialsPage.error) && materialsQueryMatches && (
              <div style={{ color: materialsPage.error ? C.danger : C.textMuted, fontSize: '11px', marginTop: '5px' }}>
                {materialsPage.error || 'Ищу на сервере...'}
              </div>
            )}
          </div>
          {user?.role && !canDeleteProjectMaterial && (
            <div style={{margin:'-4px 0 12px',color:C.textMuted,fontSize:'11px'}}>
              Остатки нельзя удалять напрямую. Для корректировки используйте накладную, перемещение, выдачу или списание.
            </div>
          )}
          {renderMaterialReconciliationPanel(selectedMaterialControlProject, { limit: 25, title: '📊 Контроль материалов объекта' })}
          {useCompactRows ? (
            <div style={{ display: 'grid', gap: '10px', width: '100%', maxWidth: 'min(720px,100%)', margin: '0 auto' }}>
              {displayedProjectMaterials.map(material => {
                const workPackage = material.workPackage || material.work_package || '';
                const quantity = Number(material.quantity || 0);
                const price = Number(material.price || 0);
                const total = quantity * price;
                const isLow = material.minQuantity && quantity < Number(material.minQuantity || 0);
                return (
                  <div
                    key={material.id}
                    {...rowFocus(material)}
                    style={{
                      outline: rowOutline(material),
                      backgroundColor: isLow ? C.dangerLight : C.bgWhite,
                      border: '1.5px solid ' + (isLow ? C.dangerBorder : C.border),
                      borderRadius: '12px',
                      padding: '12px',
                      display: 'grid',
                      gap: '10px',
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0 }}>
                        <b style={{ display: 'block', color: C.text, fontSize: '14px', lineHeight: 1.25, overflowWrap: 'anywhere' }}>{material.name}</b>
                        {workPackage && (
                          <div style={{ fontSize: '11px', color: C.textSec, marginTop: '4px', overflowWrap: 'anywhere' }}>
                            📁 {workPackage}
                          </div>
                        )}
                        <span style={{ display: 'block', color: C.textSec, fontSize: '12px', marginTop: '3px' }}>{material.category || 'Без категории'}</span>
                      </div>

                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: '8px' }}>
                      <div>
                        <div style={{ fontSize: '10px', color: C.textSec, textTransform: 'uppercase', letterSpacing: '.03em' }}>Кол-во</div>
                        <b style={{ color: C.text, fontSize: '13px', overflowWrap: 'anywhere' }}>{material.quantity} {m29DisplayUnit(material.name, material.unit)}</b>
                      </div>
                      {showMoney && <><div>
                        <div style={{ fontSize: '10px', color: C.textSec, textTransform: 'uppercase', letterSpacing: '.03em' }}>Цена</div>
                        <b style={{ color: C.text, fontSize: '13px', overflowWrap: 'anywhere' }}>{formatRub(price)}</b>
                      </div>
                      <div>
                        <div style={{ fontSize: '10px', color: C.textSec, textTransform: 'uppercase', letterSpacing: '.03em' }}>Сумма</div>
                        <b style={{ color: C.success, fontSize: '13px', overflowWrap: 'anywhere' }}>{formatRub(total)}</b>
                      </div></>}
                    </div>
                    {isLow && <span style={{ ...badge(C.danger, C.dangerLight, C.dangerBorder), justifySelf: 'start', fontSize: '11px' }}>Мало!</span>}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ width: '100%', overflowX: 'auto' }}>
              <table style={tbl}>
                <thead>
                  <tr>
                    <th style={tblH}>Наименование</th>
                    <th style={tblH}>Кат.</th>
                    <th style={tblH}>Кол-во</th>
                    {showMoney && <><th style={tblH}>Цена</th>
                    <th style={tblH}>Сумма</th></>}

                  </tr>
                </thead>
                <tbody>
                  {displayedProjectMaterials.map(material => (
                    <tr key={material.id} {...rowFocus(material)} style={{ outline: rowOutline(material), backgroundColor: material.minQuantity && material.quantity < material.minQuantity ? C.dangerLight : 'transparent' }}>
                      <td style={tblC}>
                        <b style={{ fontSize: '13px' }}>{material.name}</b>
                        {(material.workPackage || material.work_package) && (
                          <div style={{ fontSize: '10px', color: C.textSec, marginTop: '3px' }}>
                            📁 {material.workPackage || material.work_package}
                          </div>
                        )}
                        {material.minQuantity && material.quantity < material.minQuantity && <span style={{ ...badge(C.danger, C.dangerLight, C.dangerBorder), marginLeft: '6px', fontSize: '10px' }}>Мало!</span>}
                      </td>
                      <td style={{ ...tblC, fontSize: '11px', color: C.textSec }}>{material.category || '—'}</td>
                      <td style={tblC}>{material.quantity + ' ' + m29DisplayUnit(material.name, material.unit)}</td>
                      {showMoney && <><td style={tblC}>{formatRub(Number(material.price || 0))}</td>
                      <td style={{ ...tblC, fontWeight: '600' }}>{formatRub((Number(material.price || 0) * Number(material.quantity || 0)))}</td></>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {hiddenProjectMaterials > 0 && (
            <button
              type="button"
              onClick={() => setVisibleObjectRows(limit => Math.min(filteredProjectMaterials.length, limit + objectRowsStep))}
              style={{...btnG, width: '100%', justifyContent: 'center', marginTop: '10px'}}
            >
              Показать ещё {Math.min(hiddenProjectMaterials, objectRowsStep)} материалов
            </button>
          )}
          {canLoadMoreFromServer && (
            <button
              type="button"
              onClick={loadNextProjectMaterials}
              disabled={materialsPage.loading}
              style={{...btnB, width: '100%', justifyContent: 'center', marginTop: '10px', opacity: materialsPage.loading ? 0.65 : 1}}
            >
              {materialsPage.loading ? 'Загружаю...' : 'Загрузить ещё материалы с сервера'}
            </button>
          )}
          {selectedWarehouseProject && !canLoadMoreFromServer && !materialsPage.loading && filteredProjectMaterials.length > 0 && (
            <p style={{ color: C.textMuted, fontSize: '11px', margin: '8px 0 0' }}>
              Показано {displayedProjectMaterials.length} из {filteredProjectMaterials.length} загруженных позиций объекта.
            </p>
          )}
        </div>
      )}

      {showTransferForm && (
        <div
          onClick={() => { if (!sending) setShowTransferForm(false); }}
          style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)', position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <div onClick={event => event.stopPropagation()} onChange={() => { if (transferError) setTransferError(''); }} className="mobile-modal" style={{ ...card, padding: isMobile ? '14px' : '20px', width: isMobile ? 'calc(100vw - 24px)' : 'min(560px,92vw)', maxWidth: '720px', maxHeight: isMobile ? 'calc(100dvh - 24px)' : '90vh', overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box' }}>
            <fieldset disabled={sending} style={{border:0,padding:0,margin:0,minWidth:0}}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <b style={{ color: C.text, fontSize: '16px' }}>🚚 Передать материал{selectedWarehouseProject?' — '+selectedWarehouseProject:''}</b>
              <button aria-label="Закрыть" title="Закрыть" onClick={() => setShowTransferForm(false)} style={{ ...btnG, padding: '4px 8px' }}>
                <X size={14} />
              </button>
            </div>
            {showTransferHint && (
              <p role="status" style={{color:C.text, margin:'0 0 12px', fontSize:'14px'}}>
                Чтобы перейти к материалу, завершите или закройте передачу и повторите поиск.
              </p>
            )}
            <label>Объект передачи
              <select value={selectedWarehouseProject||''} onChange={event=>{
                const fromLocation=event.target.value;
                setSelectedWarehouseProject(fromLocation);
                setNewTransfer(createMaterialTransferForm({items:[],fromLocation}));
                setTransferMaterialSearch('');
              }} style={inp}>
                <option value="">Выберите объект</option>
                {visibleWarehouseProjects.map(project=><option key={project.id} value={project.name}>{project.name}</option>)}
              </select>
            </label>
            {!selectedWarehouseProject ? <p role="status">{visibleWarehouseProjects.length?'Выберите объект, чтобы увидеть остатки и получателей.':'Нет доступных объектов для передачи.'}</p> : <>
            <p style={{ fontSize: '12px', color: C.textSec, marginBottom: '6px' }}>Выберите материал:</p>
            <div style={{ position: 'relative', marginBottom: '8px' }}>
              <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
              <input
                value={transferMaterialSearch}
                onChange={event => setTransferMaterialSearch(event.target.value)}
                placeholder="Поиск для передачи: материал, пакет, категория"
                style={{ ...inp, marginBottom: 0, paddingLeft: 32, width: '100%', boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1.5px solid ' + C.border, borderRadius: '8px', padding: '8px', marginBottom: '10px' }}>
              {displayedTransferSourceMaterials.map((material, index) => (
                <div key={index} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 0', borderBottom: '1px solid ' + C.border, flexWrap: isMobile ? 'wrap' : 'nowrap' }}>
                  <input
                    type='checkbox'
                    checked={selectedTransferItems.some(item => transferItemKey(item) === transferItemKey({materialName: material.name, unit: material.unit || 'шт', workPackage: material.workPackage || material.work_package || ''}))}
                    onChange={event => {
                      const item = {
                        materialName: material.name,
                        unit: material.unit || 'шт',
                        workPackage: material.workPackage || material.work_package || '',
                        quantity: '',
                      };
                      updateTransferItems(currentItems => {
                        const existing = (currentItems || []).filter(row => transferItemKey(row) !== transferItemKey(item));
                        return event.target.checked ? [...existing, item] : existing;
                      });
                    }}
                    style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <span style={{ flex: '1 1 180px', minWidth: 0, fontSize: '12px', color: C.text, overflowWrap: 'anywhere' }}>
                    {material.name}
                    {(material.workPackage || material.work_package) && <span style={{ color: C.textSec }}> · 📁 {material.workPackage || material.work_package}</span>}
                  </span>
                  <span style={{ fontSize: '11px', color: C.textSec, flex: isMobile ? '0 0 100%' : '0 0 auto', paddingLeft: isMobile ? '24px' : 0 }}>Остаток: {material.quantity} {m29DisplayUnit(material.name, material.unit)}</span>
                </div>
              ))}
              {filteredTransferSourceMaterials.length === 0 && (
                <div style={{ padding: '14px 8px', color: C.textMuted, fontSize: '12px', textAlign: 'center' }}>
                  Материал не найден по текущему поиску
                </div>
              )}
            </div>
            {hiddenTransferMaterials > 0 && (
              <button
                type="button"
                onClick={() => setVisibleTransferRows(limit => Math.min(filteredTransferSourceMaterials.length, limit + transferRowsStep))}
                style={{ ...btnG, width: '100%', justifyContent: 'center', marginBottom: '10px' }}
              >
                Показать ещё {Math.min(hiddenTransferMaterials, transferRowsStep)} материалов
              </button>
            )}
            {selectedTransferItems.length > 0 && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(3,minmax(0,1fr))' : 'repeat(4,minmax(0,1fr))', gap: '8px', marginBottom: '10px' }}>
                  <div style={{ padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1px solid ' + C.border }}><p style={{ margin: '0 0 3px', color: C.textSec, fontSize: '10px' }}>Выбрано</p><b style={{ color: C.text }}>{selectedTransferItems.length}</b></div>
                  <div style={{ padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1px solid ' + C.border }}><p style={{ margin: '0 0 3px', color: C.textSec, fontSize: '10px' }}>С количеством</p><b style={{ color: C.warning }}>{selectedTransferItems.filter(item => toNum(item.quantity) > 0).length}</b></div>
                  <div style={{ padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1px solid ' + C.border }}><p style={{ margin: '0 0 3px', color: C.textSec, fontSize: '10px' }}>Ошибки</p><b style={{ color: transferOverStock ? C.danger : C.success }}>{selectedTransferItems.filter(overStockForItem).length}</b></div>
                  <div style={{ gridColumn: isMobile ? '1 / -1' : undefined, padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1px solid ' + C.border }}><p style={{ margin: '0 0 3px', color: C.textSec, fontSize: '10px' }}>Получатель</p><b style={{ color: newTransfer.toPerson ? C.accent : C.textMuted, overflowWrap: 'anywhere' }}>{newTransfer.toPerson || '—'}</b></div>
                </div>
                <div style={{ display: 'grid', gap: '8px', marginBottom: '10px' }}>
                  {selectedTransferItems.map(item => {
                    const stock = stockForTransferItem(item);
                    const stockQty = toNum(stock?.quantity);
                    const qty = requestedByStock.get(stock) || 0;
                    const over = overStockForItem(item);
                    const available = Math.max(0, Number((stockQty - qty + toNum(item.quantity)).toFixed(8)));
                    return (
                      <div key={transferItemKey(item)} style={{ padding: '10px', backgroundColor: over ? C.dangerLight : C.bg, border: '1.5px solid ' + (over ? C.dangerBorder : C.border), borderRadius: '8px' }}>
                        <div className='mobile-two-cols' style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'minmax(180px,1fr) 120px auto auto', gap: '8px', alignItems: 'center' }}>
                          <div style={{ minWidth: 0 }}>
                            <b style={{ display: 'block', fontSize: '13px', color: C.text, overflowWrap: 'anywhere' }}>{item.materialName}</b>
                            {item.workPackage && <span style={{ display: 'block', color: C.textSec, fontSize: '10px', marginTop: '2px' }}>Пакет: {item.workPackage}</span>}
                            {hasInvoiceSource(item) && <span style={{display:'block',fontSize:'10px',color:C.textSec}}>{transferSourceLabel(item).slice(3)}</span>}
                          </div>
                          <input placeholder='Кол-во *' type='number' step='any' inputMode='decimal' value={item.quantity} onChange={event => updateTransferItems(selectedTransferItems.map(row => transferItemKey(row) === transferItemKey(item) ? { ...row, quantity: event.target.value } : row))} style={{ ...inp, marginBottom: 0, width: isMobile ? '100%' : '120px' }} />
                          <span style={{ fontSize: '12px', color: C.textSec }}>{item.unit}</span>
                          <SubmitButton type='button' aria-label={`Удалить ${item.materialName}${transferSourceLabel(item)}`} onClick={() => updateTransferItems(selectedTransferItems.filter(row => transferItemKey(row) !== transferItemKey(item)))} style={{ ...btnG, padding: '6px 9px', justifySelf: 'start' }}><X size={12}/> Удалить</SubmitButton>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px', fontSize: '11px', color: over ? C.danger : C.textSec }}>
                          <span>Остаток: {stockQty} {item.unit}</span>
                          {over ? <>
                            <strong role="alert">Не хватает {Number((qty - stockQty).toFixed(8))} {item.unit}. Доступно {available} {item.unit}</strong>
                            {available > 0 && <SubmitButton type="button" style={btnG} onClick={() =>
                              updateTransferItems(selectedTransferItems.map(row => row === item ? { ...row, quantity: String(available) } : row))
                            }>Указать {available} {item.unit}</SubmitButton>}
                          </> : <span>Останется после всех строк: {Number((stockQty - qty).toFixed(8))} {item.unit}</span>}
                        </div>
                        {stock && stockQty === 0 && (
                          <p role="status" style={{ margin: '6px 0 0', fontSize: '12px', color: C.text }}>
                            Выдать пока нечего. Если материал уже поступил, проверьте входной контроль на объекте.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {selectedTransferItems.map(item => {
                  if (toNum(stockForTransferItem(item)?.quantity) <= 0) return null;
                  const materialName = (item.materialName || '').toLowerCase().trim();
                  const matches = (supplyRequests || []).filter(request => {
                    if (request.project !== selectedWarehouseProject) return false;
                    const company = request.companyId ?? request.company_id;
                    const project = request.projectId ?? request.project_id;
                    if (company != null && Number(company) !== transferCompany) return false;
                    if (project != null && Number(project) !== Number(projectId)) return false;
                    if (request.status === 'Отменена' || request.status === 'Отклонена') return false;
                    return materialName && (request.materialName || '').toLowerCase().trim() === materialName;
                  });
                  if (matches.length !== 1) return null;
                  const [matchedRequest] = matches;
                  if (!matchedRequest.unit || toNum(matchedRequest.quantity) <= 0) return null;
                  if (_normalizeUnit(matchedRequest.unit) === _normalizeUnit(item.unit)) return null;
                  const conversion = convertUnits(item.materialName, matchedRequest.quantity, matchedRequest.unit, item.unit);
                  if (conversion) {
                    return (
                      <div key={transferItemKey(item)} style={{ padding: '10px 12px', backgroundColor: C.infoLight, border: '1.5px solid ' + C.infoBorder, borderRadius: '8px', marginBottom: '10px', fontSize: '12px' }}>
                        📐 <b style={{ color: C.text }}>{item.materialName}: заявка была на {matchedRequest.quantity} {matchedRequest.unit}</b>, склад в {item.unit}. Это ≈ <b style={{ color: C.accent }}>{conversion.qty.toFixed(2)} {item.unit}</b>.
                        <p style={{ margin: '4px 0 6px', color: C.textSec, fontSize: '11px' }}>{conversion.note}</p>
                        <SubmitButton onClick={() => updateTransferItems(selectedTransferItems.map(row => transferItemKey(row) === transferItemKey(item) ? { ...row, quantity: Number(conversion.qty.toFixed(3)) } : row))} style={{ ...btnGr, padding: '4px 10px', fontSize: '11px' }}>
                          <Check size={11} />
                          Подставить {conversion.qty.toFixed(2)} {item.unit}
                        </SubmitButton>
                      </div>
                    );
                  }
                  return (
                    <div key={transferItemKey(item)} style={{ padding: '10px 12px', backgroundColor: C.warningLight, border: '1.5px solid ' + C.warningBorder, borderRadius: '8px', marginBottom: '10px', fontSize: '12px', color: C.text }}>
                      ⚠️ {item.materialName}: заявка в <b>{matchedRequest.quantity} {matchedRequest.unit}</b>, на складе в <b>{item.unit}</b>. Конверсия не задана — пересчитайте вручную.
                    </div>
                  );
                })}
              </>
            )}
            <select aria-label="Кому передать" disabled={!recipients.length}
              value={recipient?.userId || ''}
              onChange={event => {
                const selected = recipients.find(row => String(row.userId) === event.target.value);
                setNewTransfer(prev => ({ ...prev, toPerson: selected?.name || '',
                  toPersonRole: selected?.role || '', toUserId: selected?.userId || '' }));
              }}
              style={inp}
            >
              <option value="">{!loaded && recipientScope ? 'Загружаем исполнителей…' : 'Кому передать *'}</option>
              {recipients.map(person => {
                const sameName = recipients.filter(row => row.name === person.name).length > 1;
                const request = !sameName && (supplyRequests || []).find(r =>
                  r.project === selectedWarehouseProject && r.createdBy === person.name &&
                  ['Утверждена','Подтверждена прорабом','Новая'].includes(r.status) &&
                  selectedTransferItems.some(item => item.materialName === r.materialName));
                return <option key={person.userId} value={person.userId}>
                  {person.name} ({person.role}){sameName ? ' · №' + person.userId : ''}
                  {request ? ' · заявка ' + request.quantity + ' ' + request.unit : ''}
                </option>;
              })}
            </select>
            {(!recipientScope || (loaded && !recipients.length)) && <p role="status">
              {!recipientScope ? 'Выберите один объект для выдачи.' : recipientList.failed
                ? 'Не удалось получить исполнителей. Откройте выдачу заново.'
                : 'Нет доступных исполнителей. Проверьте назначение на объект и разделы работ.'}
            </p>}
            {(() => {
              const selectedPackages = [...new Set(selectedTransferItems.map(item => item.workPackage || '').filter(Boolean))];
              const missingPackageCount = selectedTransferItems.filter(item => !(item.workPackage || '').trim()).length;
              const packageSelectValue = selectedPackages.length === 1 ? selectedPackages[0] : (newTransfer.workPackage || '');
              const showPackageControl = selectedTransferItems.length > 0 && (manualTransferPackageEdit || transferMissingPackage);
              const packageHint = (() => {
                if (transferMissingPackage) {
                  return `У ${missingPackageCount} строк пакет не определён. Выберите пакет, чтобы передача и дальнейшее списание прошли в одном разделе работ.`;
                }
                if (missingPackageCount > 0) {
                  return `У ${missingPackageCount} строк пакет не указан. Если выдаёте исполнителю, система попросит выбрать пакет перед сохранением.`;
                }
                if (selectedPackages.length > 1) {
                  return `У выбранных строк разные пакеты: ${selectedPackages.slice(0, 3).join(', ')}${selectedPackages.length > 3 ? '...' : ''}. Каждая строка уйдёт в своём пакете.`;
                }
                if (selectedPackages.length === 1) {
                  return `Пакет берётся из выбранной строки склада: ${selectedPackages[0]}.`;
                }
                return 'Пакет будет взят из строки склада после выбора материала.';
              })();
              return (
                <>
                  {selectedTransferItems.length > 0 && (
                    <div style={{ padding: '10px 12px', backgroundColor: transferMissingPackage ? C.warningLight : C.infoLight, border: '1.5px solid ' + (transferMissingPackage ? C.warningBorder : C.infoBorder), borderRadius: '8px', color: C.text, fontSize: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                        <b style={{ color: transferMissingPackage ? C.warning : C.info }}>Пакет работ</b>
                        {!showPackageControl && (
                          <button type='button' onClick={() => setManualTransferPackageEdit(true)} style={{ ...btnG, padding: '4px 10px', fontSize: '11px' }}>
                            Изменить вручную
                          </button>
                        )}
                      </div>
                      <p style={{ margin: '5px 0 0', color: C.textSec }}>{packageHint}</p>
                    </div>
                  )}
                  {showPackageControl && (
                    <select
                      value={packageSelectValue}
                      onChange={event => {
                        updateTransferItems(selectedTransferItems.length > 0
                          ? selectedTransferItems.map(item => ({ ...item, workPackage: event.target.value }))
                          : [{ materialName: newTransfer.materialName, quantity: newTransfer.quantity, unit: newTransfer.unit || 'шт', workPackage: event.target.value }]);
                        if (event.target.value) setManualTransferPackageEdit(false);
                      }}
                      style={{ ...inp, borderColor: transferMissingPackage ? C.warning : inp.borderColor }}
                    >
                      <option value=''>{selectedTransferItems.length > 1 && selectedPackages.length > 1 ? 'Разные пакеты в выбранных строках' : (transferNeedsPackage ? 'Пакет работ *' : 'Пакет работ')}</option>
                      {transferPackageOptions.map(packageName => (
                        <option key={packageName} value={packageName}>{packageName}</option>
                      ))}
                    </select>
                  )}
                  {manualTransferPackageEdit && !transferMissingPackage && (
                    <button type='button' onClick={() => setManualTransferPackageEdit(false)} style={{ ...btnG, justifyContent: 'center' }}>
                      Оставить пакеты из строк склада
                    </button>
                  )}
                </>
              );
            })()}
            <label className="form-date"><span>Дата передачи · дд.мм.гггг</span><input title="Дата передачи · ДД.ММ.ГГГГ" aria-label="Дата передачи" type='date' value={newTransfer.transferDate} onChange={event => setNewTransfer({ ...newTransfer, transferDate: event.target.value })} style={inp} /></label>
            <input placeholder='Примечание' value={newTransfer.notes} onChange={event => setNewTransfer({ ...newTransfer, notes: event.target.value })} style={inp} />
            {(transferMissingPackage || transferOverStock) && (
              <div style={{ padding: '10px 12px', backgroundColor: transferOverStock ? C.dangerLight : C.warningLight, border: '1.5px solid ' + (transferOverStock ? C.dangerBorder : C.warningBorder), borderRadius: '8px', color: transferOverStock ? C.danger : C.warning, fontSize: '12px', fontWeight: 700 }}>
                {transferOverStock
                  ? 'Нельзя выдать больше остатка. Проверьте строки, выделенные красным.'
                  : 'Для выдачи мастеру, бригадиру или субподрядчику выберите пакет работ.'}
              </div>
            )}
            <FormErrorNotice message={transferError || submissionError} onClose={() => setTransferError('')} />
            {uncertain && <label style={{display:'block',marginBottom:10}}>
              <input type="checkbox" checked={false} onChange={()=>setUncertain(false)} />
              Сверил журнал, передача не проведена
            </label>}
            {!writableCompany && <p role="status">Для передачи выберите компанию этого объекта.</p>}
            {writableCompany && !uncertain && !canSaveObjectTransfer && !transferMissingPackage && !transferOverStock && <p role="status">
              {!recipient?'Выберите получателя':!selectedTransferItems.length?'Выберите материал':'Введите количество'}
            </p>}
            <div className='mobile-actions' style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
              <button type="button" onClick={sendTransfer} disabled={sending || !canSaveObjectTransfer}
                style={{ ...btnO, opacity: canSaveObjectTransfer ? 1 : 0.55, cursor: canSaveObjectTransfer ? 'pointer' : 'not-allowed' }}>
                <Check size={14} />
                {sending ? 'Передаём…' : 'Передать'}
              </button>
              <button onClick={() => setShowTransferForm(false)} style={btnG}>
                <X size={14} />
                Отмена
              </button>
            </div>
            </>}
            </fieldset>
          </div>
        </div>
      )}
    </div>
  );
}
