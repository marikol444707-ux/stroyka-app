import { checkedWrite } from '../../utils/checkedWrite';
import {
  buildInternalWarehouseReceiptNumber,
  buildScanDraftInvoiceNumber,
} from '../../utils/accountingInvoices';
import {
  createIssueToolForm,
  createToolForm,
  createWarehouseInvoiceForm,
  createWarehouseMovementForm,
} from './warehouseInitialForms';
import { confirmAction } from '../../utils/actionDialogs';

export const createWarehouseCrudActions = ({
  API,
  addActivity,
  calcVat,
  createInvoiceControlReviewTasksForInvoice,
  editingItem,
  getProjectWorkPackageOptions,
  issueToolData,
  newInvoice,
  newMovement,
  newTool,
  notify,
  projects,
  refreshData,
  returnToolCondition,
  setEditingItem,
  setIssueToolData,
  setNewInvoice,
  setNewMovement,
  setNewTool,
  setReturnToolCondition,
  setShowReceiveDialog,
  setShowForm,
  setShowIssueToolModal,
  setShowReturnToolModal,
  setShowScanInvoice,
  suppliers,
  user,
}) => {
  const openReceiveInvoice = (preselectedLocation, options = {}) => {
    const assignedProjectNames = [
      ...(Array.isArray(user?.assignedProjects) ? user.assignedProjects : []),
      ...(Array.isArray(user?.assigned_projects) ? user.assigned_projects : []),
      user?.projectName,
      user?.project_name,
      user?.project,
    ].map((project) => {
      if (!project) return '';
      if (typeof project === 'string') return project;
      return project.name || project.projectName || project.project_name || '';
    }).map((project) => String(project).trim()).filter(Boolean);
    const assignedProjectSet = new Set(assignedProjectNames);
    let location = preselectedLocation || '';
    if (!location && user?.role === 'прораб') {
      const projectFromList = assignedProjectNames.length
        ? (projects || []).find((project) => project?.name && !project.archived && project.status !== 'Завершён' && assignedProjectSet.has(project.name))
        : null;
      location = projectFromList?.name || assignedProjectNames[0] || '';
    }
    if (!location) location = 'Основной склад';
    const mode = options.mode || (options.scanFirst ? 'scan' : '');
    if (options.keepDraft && (mode === 'scan' || mode === 'manual')) {
      setNewInvoice(prev => ({ ...(prev || {}), manualReceiptReview: mode === 'manual', saveError: '' }));
      setShowReceiveDialog(false);
      setShowScanInvoice(true);
      return;
    }
    if (!mode && newInvoice?.originalUrls?.length && !newInvoice.receiptCompleted
        && (!preselectedLocation || newInvoice.location === preselectedLocation)) {
      setShowScanInvoice(true);
      return;
    }
    const warehouseTarget = location && location !== 'Основной склад' ? 'object' : 'main';
    setNewInvoice({
      ...createWarehouseInvoiceForm(),
      receiptDraftId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      date:new Date().toISOString().split('T')[0],
      acceptedBy:user?.name||'',
      location,
      project:warehouseTarget === 'object' ? location : '',
      warehouseTarget,
      sourceType:warehouseTarget === 'object' ? 'manual_project_invoice' : 'manual_main_invoice',
      supplier:'',
      totalWithVat:0,
      manualReceiptReview: mode === 'manual',
    });
    if (mode === 'scan' || mode === 'manual') {
      setShowReceiveDialog(false);
      setShowScanInvoice(true);
      return;
    }
    setShowReceiveDialog(true);
  };

  const saveInvoiceNew = async () => {
    const isScannedInvoice = String(newInvoice.sourceType || '').startsWith('scan_') || Boolean(newInvoice.scanDocumentType || newInvoice.scanWarnings);
    if (!newInvoice.location) {
      setNewInvoice(prev => ({...prev, locationError: 'Выберите, куда оприходовать: основной склад или объект.'}));
      return false;
    }
    const noSupplierName = !String(
      newInvoice.supplier || newInvoice.supplierName || newInvoice.newSupplierName || '',
    ).trim() && !(Number(newInvoice.supplierId) > 0);
    const inventoryOnlyMainReceipt = newInvoice.location === 'Основной склад' && (
      newInvoice.inventoryOnly === true
      || newInvoice.scanDocumentType === 'inventory_act'
      || (noSupplierName && (newInvoice.manualEntry === true || newInvoice.manualQuantityConfirmed === true) && !(newInvoice.originalUrls || newInvoice.photos || []).length)
    );
    const invoiceNumber = String(newInvoice.number || '').trim()
      || (inventoryOnlyMainReceipt ? buildInternalWarehouseReceiptNumber() : '')
      || (isScannedInvoice ? buildScanDraftInvoiceNumber() : '');
    if (!invoiceNumber || newInvoice.items.filter(i=>i.name&&i.quantity).length===0) {
      setNewInvoice(prev => ({...prev, saveError: inventoryOnlyMainReceipt ? 'Добавьте материалы' : 'Заполните номер накладной и материалы'}));
      return false;
    }
    const supplierId = inventoryOnlyMainReceipt ? null : (Number(newInvoice.supplierId) || null);
    const selectedSupplier = supplierId
      ? suppliers.find(s=>s.id===supplierId)
      : null;
    const freeTextSupplierName = newInvoice.isNewSupplier
      ? (newInvoice.supplier || newInvoice.newSupplierName)
      : '';
    const resolvedSupplierName = inventoryOnlyMainReceipt
      ? ''
      : String(
        selectedSupplier?.name
        || freeTextSupplierName
        || '',
      ).trim();
    if (!inventoryOnlyMainReceipt && newInvoice.location === 'Основной склад' && !supplierId && !resolvedSupplierName) {
      setNewInvoice(prev => ({...prev, saveError: 'Выберите поставщика или включите режим «Без поставщика и оплаты»'}));
      return false;
    }
    const invoiceProject = newInvoice.location !== 'Основной склад' ? newInvoice.location : '';
    const invoicePackages = invoiceProject ? getProjectWorkPackageOptions(invoiceProject) : [];
    const defaultWorkPackage = newInvoice.workPackage || (invoicePackages.length === 1 ? invoicePackages[0] : '');
    const validItems = newInvoice.items
      .filter(i=>i.name&&i.quantity)
      .map(i=>({...i, workPackage:i.workPackage || i.work_package || defaultWorkPackage}));
    const rowsTotal = validItems.reduce((s,i)=>s+(Number(i.lineTotal||0)||Number(i.quantity)*Number(i.price||0)),0);
    const declaredTotal = Number(newInvoice.totalWithVat||0);
    const declaredBase = Number(newInvoice.totalBase||0);
    const declaredVat = Number(newInvoice.totalVat||0);
    const totalBefore = declaredTotal > 0 ? declaredTotal : (declaredBase > 0 && declaredVat > 0 ? declaredBase + declaredVat : rowsTotal);
    const calculatedVat = calcVat(totalBefore, newInvoice.vat);
    const inferredVat = declaredVat > 0 ? declaredVat : (declaredTotal > 0 && declaredBase > 0 ? Math.max(0, declaredTotal - declaredBase) : 0);
    const vatCalc = {
      base: declaredBase > 0 ? declaredBase : calculatedVat.base,
      vat: inferredVat > 0 ? inferredVat : calculatedVat.vat,
      total: totalBefore,
    };
    const photoUrls = Array.isArray(newInvoice.photoUrls) && newInvoice.photoUrls.length ? newInvoice.photoUrls : (Array.isArray(newInvoice.photos) ? newInvoice.photos : []);
    const photoUrl = photoUrls.length > 0 ? photoUrls[0] : (newInvoice.photoUrl || '');
    const hasCheckedOriginal = newInvoice.physicalReceiptConfirmed === true && newInvoice.newDocumentConfirmed === true && newInvoice.receiptDocument;
    const manualDraft = !String(newInvoice.sourceType || '').startsWith('scan_') && !newInvoice.scanDocumentType && !inventoryOnlyMainReceipt;
    if (manualDraft && !hasCheckedOriginal && !photoUrls.length) {
      setNewInvoice(prev => ({...prev, saveError: 'Сначала загрузите оригинал накладной (PDF или фото) или откройте «Принять товар» → «Вручную» и подтвердите количество. Черновик останется в этой форме.'}));
      return false;
    }
    const warehouseTarget = newInvoice.warehouseTarget || (invoiceProject ? 'object' : 'main');
    const selectedAction = inventoryOnlyMainReceipt
      ? 'receive_stock_without_supplier'
      : (newInvoice.selectedAction || 'receive_to_warehouse');
    const sourceType = inventoryOnlyMainReceipt
      ? 'manual_main_receipt'
      : (newInvoice.sourceType || (invoiceProject ? 'manual_project_invoice' : 'manual_main_invoice'));
    const materialMatch = validItems.map((item, index) => ({
      row:index+1,
      name:item.name || '',
      quantity:Number(item.quantity || 0) || 0,
      unit:item.unit || '',
      workPackage:item.workPackage || item.work_package || '',
      estimateMatched:Boolean(item.estimateMaterialId || item.estimateItemId || item.workPackage || item.work_package),
      needsReview:invoiceProject ? !(item.workPackage || item.work_package) : false,
    }));
    const inv = {
      id:Date.now(),
      number:invoiceNumber,
      date:newInvoice.date,
      supplierId:inventoryOnlyMainReceipt ? null : supplierId,
      supplierName:inventoryOnlyMainReceipt ? '' : resolvedSupplierName,
      supplierInn:inventoryOnlyMainReceipt ? '' : (newInvoice.supplierInn || ''),
      supplierKpp:inventoryOnlyMainReceipt ? '' : (newInvoice.supplierKpp || ''),
      supplierOgrn:inventoryOnlyMainReceipt ? '' : (newInvoice.supplierOgrn || ''),
      acceptedBy:newInvoice.acceptedBy||user.name,
      location:newInvoice.location,
      project:invoiceProject,
      vat:newInvoice.vat,
      photoUrl,
      photos:photoUrls,
      photoUrls,
      pagesCount:newInvoice.pagesCount||photoUrls.length||1,
      items:validItems,
      totalBase:vatCalc.base,
      totalVat:vatCalc.vat,
      totalWithVat:vatCalc.total,
      status:'Принята',
      addedBy:user.name,
      warehouseTarget,
      inventoryOnly:inventoryOnlyMainReceipt,
      accountingRequired:!inventoryOnlyMainReceipt,
      syncSupplierInvoice:!inventoryOnlyMainReceipt,
      selectedAction,
      sourceType,
      sourceId:newInvoice.sourceId||null,
      materialMatch,
      receiptDocument: newInvoice.receiptDocument || (manualDraft && photoUrls.length ? {
        documentType: 'waybill',
        waybillNumber: invoiceNumber,
        waybillDate: newInvoice.date,
        lines: validItems.map(item => ({ materialName: item.name, unit: item.unit, quantity: item.quantity })),
      } : undefined),
      originalUrls: (newInvoice.originalUrls && newInvoice.originalUrls.length) ? newInvoice.originalUrls : photoUrls,
      physicalReceiptConfirmed: newInvoice.physicalReceiptConfirmed === true || (manualDraft && (photoUrls.length > 0 || newInvoice.manualQuantityConfirmed === true)),
      newDocumentConfirmed: newInvoice.newDocumentConfirmed === true || (manualDraft && (photoUrls.length > 0 || newInvoice.manualQuantityConfirmed === true)),
      manualQuantityConfirmed: newInvoice.manualQuantityConfirmed === true,
    };
    const savedInv = inv;
    const invoiceRes = await fetch(API+'/warehouse-invoices',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(savedInv)});
    if (!invoiceRes.ok) {
      const err = await invoiceRes.json().catch(()=>({}));
      const detail = typeof err.detail === 'string' ? err.detail : 'Не удалось сохранить накладную';
      setNewInvoice(prev => ({...prev, saveError: detail}));
      return false;
    }
    let reviewTasksCreated = 0;
    try {
      reviewTasksCreated = await createInvoiceControlReviewTasksForInvoice(savedInv);
    } catch (err) {
      console.warn('invoice material review tasks failed', err);
    }
    addActivity('Принята накладная №'+invoiceNumber);
    let refreshFailed = false;
    try { await refreshData(); } catch (_error) { refreshFailed = true; }
    setNewInvoice(prev => prev === newInvoice ? createWarehouseInvoiceForm() : prev);
    setShowForm(false);
    if (refreshFailed) alert('Накладная принята, но список не обновился. Не принимайте её повторно.');
    else notify('Накладная №'+invoiceNumber+' принята'+(reviewTasksCreated ? ' · задач ИИ-контроля: '+reviewTasksCreated : ''),'invoice');
    return true;
  };

  const movementRequestId = () => (window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
      const value = (Math.random() * 16) | 0;
      return (char === 'x' ? value : ((value & 0x3) | 0x8)).toString(16);
    }));

  const applyWarehouseMovement = async () => {
    const refreshWarehouse = async () => {
      try { await refreshData(); } catch (_error) { /* Operation result remains authoritative. */ }
    };
    const movementError = (message, selectedMaterials = newMovement.selectedMaterials) => {
      setNewMovement({ ...newMovement, selectedMaterials, saveError: message });
      return { success: false };
    };
    if (!newMovement.toLocation) return movementError('Выберите куда переместить');
    const selected = (newMovement.selectedMaterials||[]).map(item => ({
      ...item,
      requestId: item.requestId || movementRequestId(),
    }));
    const movementDate = newMovement.date || new Date().toISOString().split('T')[0];
    if (selected.length===0) return movementError('Выберите материалы');
    if (selected.some(item => !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0)) {
      return movementError('Укажите положительное количество для каждого выбранного материала');
    }
    setNewMovement({ ...newMovement, date: movementDate, selectedMaterials: selected, saveError: '' });
    let reviewRequired = 0;
    let reviewTasksCreated = 0;
    const createdMovements = [];
    for (let index = 0; index < selected.length; index += 1) {
      const item = selected[index];
      const itemWorkPackage = item.workPackage || item.work_package || newMovement.workPackage || '';
      let res;
      try {
        res = await fetch(API+'/warehouse-movements',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({materialName:item.name,fromLocation:newMovement.fromLocation,toLocation:newMovement.toLocation,quantity:Number(item.quantity),unit:item.unit,workPackage:itemWorkPackage,date:movementDate,notes:newMovement.notes,invoiceId:item.invoiceId ?? null,invoiceLineIndex:item.invoiceLineIndex ?? null,requestId:item.requestId})});
      } catch (_error) {
        if (index > 0) await refreshWarehouse();
        return movementError(index > 0
          ? `Перемещено позиций: ${index}. Остальные оставлены в форме. Проверьте соединение и повторите.`
          : 'Не удалось выполнить перемещение. Проверьте соединение и повторите.',
          index > 0 ? selected.slice(index) : selected);
      }
      if (!res.ok) {
        const err = await res.json().catch(()=>({}));
        if (index > 0) await refreshWarehouse();
        return movementError(index > 0
          ? `${err.detail || 'Не удалось выполнить перемещение материала'} Перемещено позиций: ${index}; остальные оставлены в форме.`
          : (err.detail || 'Не удалось выполнить перемещение материала'),
          index > 0 ? selected.slice(index) : selected);
      }
      const movement = await res.json().catch(()=>({}));
      createdMovements.push(movement);
      if (movement?.estimateControl?.needsReview) reviewRequired += 1;
      if (movement?.estimateReviewTaskId) reviewTasksCreated += 1;
    }
    notify(
      reviewRequired
        ? 'Перемещение выполнено · требуют сметного разбора: ' + reviewRequired + (reviewTasksCreated ? ' · задачи созданы: ' + reviewTasksCreated : '')
        : 'Перемещение выполнено',
      reviewRequired ? 'ai' : 'material'
    );
    setNewMovement(createWarehouseMovementForm());
    await refreshWarehouse();
    return {success: true, moved: selected.length, movements: createdMovements};
  };

  const deleteMaterial = async () => {
    alert('Физическое удаление материала объекта отключено. Используйте списание, возврат, перемещение или корректировку, чтобы сохранить историю объекта.');
  };

  const deleteMainMaterial = async () => {
    alert('Физическое удаление материала основного склада отключено. Используйте корректировку склада, перемещение или инвентаризацию, чтобы сохранить историю движения.');
  };

  const saveTool = async () => {
    if (!newTool.name) return false;
    const data = {...newTool, cost: Number(newTool.cost), masterId: newTool.masterId ? Number(newTool.masterId) : null};
    delete data.saveError;
    try {
      const response = editingItem
        ? await fetch(API + '/tools/' + editingItem.id, {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)})
        : await fetch(API + '/tools', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
      if (!response.ok) {
        const error = await response.json().catch(()=>({}));
        setNewTool(prev => ({...prev, saveError: error.detail || 'Не удалось сохранить инструмент'}));
        return false;
      }
    } catch (_error) {
      setNewTool(prev => ({...prev, saveError: 'Не удалось сохранить инструмент. Проверьте соединение и повторите попытку.'}));
      return false;
    }
    await refreshData('warehouse');
    setNewTool(createToolForm());
    setEditingItem(null);
    setShowForm(false);
    return true;
  };

  const deleteTool = async (id) => {
    if (!(await confirmAction('Удалить?'))) return;
    if (!await checkedWrite(API + '/tools/' + id, {method: 'DELETE'})) return false;
    await refreshData();
  };

  const issueTool = async (tool) => {
    const {masterName, project, issueType} = issueToolData;
    if (!masterName) {
      setIssueToolData(prev => ({...prev, saveError: 'Выберите мастера'}));
      return;
    }
    const updated = {...tool, status: issueType === 'В счёт зарплаты' ? 'У мастера (куплен)' : 'У мастера', location: 'У мастера', masterName, project, issueType};
    if (!await checkedWrite(API + '/tools/' + tool.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(updated)})) return false;
    if (!await checkedWrite(API + '/tool-history', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({toolId: tool.id, toolName: tool.name, action: 'Выдача', fromLocation: tool.location, toLocation: 'У мастера — ' + masterName, masterName, project, issueType, condition: 'Исправен', date: new Date().toISOString().split('T')[0], createdBy: user.name})})) return false;
    await refreshData();
    setShowIssueToolModal(null);
    setIssueToolData(createIssueToolForm());
  };

  const returnTool = async (tool) => {
    const updated = {...tool, status: returnToolCondition === 'Исправен' ? 'На складе' : 'На ремонте', location: 'Основной склад', masterName: '', project: '', issueType: ''};
    if (!await checkedWrite(API + '/tools/' + tool.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(updated)})) return false;
    if (!await checkedWrite(API + '/tool-history', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({toolId: tool.id, toolName: tool.name, action: 'Возврат', fromLocation: 'У мастера — ' + tool.masterName, toLocation: 'Основной склад', masterName: tool.masterName, project: tool.project, condition: returnToolCondition, date: new Date().toISOString().split('T')[0], createdBy: user.name})})) return false;
    await refreshData();
    setShowReturnToolModal(null);
    setReturnToolCondition('Исправен');
  };

  return {
    applyWarehouseMovement,
    deleteMaterial,
    deleteMainMaterial,
    openReceiveInvoice,
    saveInvoiceNew,
    saveTool,
    deleteTool,
    issueTool,
    returnTool,
  };
};
