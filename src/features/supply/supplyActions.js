import { checkedWrite } from '../../utils/checkedWrite';
import { confirmAction } from '../../utils/actionDialogs';
import { emptySupplierForm, hasSupplierLegalIdentity, normalizeSupplierPayload } from '../../utils/supplierUtils';
import { supplyNotificationSummary } from '../../utils/supplyNotificationUtils';
import { createOfferInvoiceForm, createRequestForm, createShipmentForm, createSupplierOfferForm } from './supplyInitialForms';

export const createSupplyActions = ({
  API,
  businessZone,
  editingItem,
  getProjectWorkPackageOptions,
  newOffer,
  newOfferInvoice,
  newRequest,
  newSupplier,
  newSupplyReq,
  notify,
  priceHints,
  projects = [],
  receiveForm,
  refreshData,
  selectedSupplierIds,
  setCompareLoadingReqId,
  setCompareResultByReq,
  setDeliveryAiLoadingId,
  setDeliveryAiResultById,
  setEditingItem,
  setInvoicingOfferId,
  setNewOffer,
  setNewOfferInvoice,
  setNewRequest,
  setNewSupplier,
  setNewSupplyReq,
  setPriceHints,
  setReceiveForm,
  setReceivingDeliveryId,
  setRequestKpLoading,
  setSelectedSupplierIds,
  setShipmentForm,
  setShippingOfferId,
  setShowForm,
  setShowRequestKpModal,
  setShowSupplyForm,
  setSuggestedSuppliers,
  setSupplyAiLoading,
  setSupplyAiText,
  setSupplyRejectId,
  setSupplyRejectReason,
  setSupplyStockCheck,
  setSupplyTab,
  shipmentForm,
  showRequestKpModal,
  supplyRejectReason,
  supplyRequests,
  user,
  companyContext = {},
  supplyRequestCreationRef = { current: false },
  offerSelectionRef = { current: new Map() },
}) => {
  const currentUser = user || {};
  const canDispatch = ['директор', 'зам_директора', 'снабженец'].includes(companyContext?.selectedCompany?.role || currentUser.role);
  const nextDispatchStep = canDispatch ? 'Выберите поставщиков через «Запросить КП».'
    : 'Запрос поставщикам отправит снабженец, заместитель или директор.';
  const showApproved = data => {
    if (['КП запрошены', 'Утверждена'].includes(data.status)) setSupplyTab?.('all');
    if (data.status === 'КП запрошены') notify('Заявка утверждена. Запросы КП созданы для поставщиков категории. Откройте «Все заявки».', 'supply');
  };
  const selectedCompanyId = Number(companyContext?.selectedCompanyId || companyContext?.selectedCompany?.companyId || 0) || null;
  const requireSelectedCompanyForWrite = () => {
    if (companyContext?.loading) {
      alert('Компании ещё загружаются. Повторите действие через пару секунд.');
      return null;
    }
    if (companyContext?.mode === 'all_companies' || !selectedCompanyId) {
      alert('Для создания заявки выберите конкретную компанию в шапке. Режим «Все компании» доступен только для просмотра.');
      return null;
    }
    return selectedCompanyId;
  };
  const exactProjectId = (projectName, companyId) => {
    if ((projectName || '').trim() === 'Основной склад') return null;
    const candidates = (projects || []).filter(project => {
      const id = Number(project?.id || 0);
      const owner = Number(project?.companyId || project?.company_id || 0);
      return id > 0 && !project?.archived
        && (project?.name || '').trim() === (projectName || '').trim()
        && (!owner || owner === Number(companyId));
    });
    if (candidates.length !== 1) {
      alert(candidates.length
        ? 'Найдено несколько объектов с таким названием. Выберите объект заново.'
        : 'Не удалось определить выбранный объект. Обновите список объектов и повторите.');
      return undefined;
    }
    return Number(candidates[0].id);
  };

  // The app supplies a useRef shared by both forms and retained across renders.
  // This prevents concurrent clicks, not retries across reloads or other tabs.
  const runRequestCreation = async (save) => {
    if (supplyRequestCreationRef.current) return;
    supplyRequestCreationRef.current = true;
    let created = false;
    try {
      await save(() => { created = true; });
    } catch (_) {
      alert(created
        ? 'Заявка создана, но следующий шаг не завершился. Проверьте список заявок и запросы КП. Повторно создавать заявку не нужно.'
        : 'Не удалось подтвердить создание заявки. Проверьте список заявок перед повторной отправкой.');
    } finally {
      supplyRequestCreationRef.current = false;
    }
  };

  const refreshCreatedRequests = async () => {
    try {
      await refreshData('supply');
    } catch (_) {
      alert('Заявка создана, но список не обновился. Обновите страницу; повторно создавать заявку не нужно.');
    }
  };

  const saveSupplier = async () => {
    if (!newSupplier.name) return;
    const companyId = requireSelectedCompanyForWrite();
    if (!companyId) return;
    if (!editingItem?.id && !hasSupplierLegalIdentity(newSupplier)) {
      alert('Для новой карточки поставщика укажите ИНН (10 или 12 цифр) либо ОГРН/ОГРНИП (13 или 15 цифр).');
      return;
    }
    const payload = { ...normalizeSupplierPayload(newSupplier), companyId };
    let res;
    if (editingItem && editingItem.id) {
      res = await fetch(API + '/suppliers/' + editingItem.id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } else {
      res = await fetch(API + '/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.detail || data.error) {
      alert(data.detail || data.error || 'Не удалось сохранить поставщика.');
      return;
    }
    await refreshData();
    setNewSupplier(emptySupplierForm());
    setEditingItem(null);
    setShowForm(false);
  };

  const deleteSupplier = async (supplier) => {
    const companyId = requireSelectedCompanyForWrite();
    if (!companyId || !supplier?.id) return;
    if (!(await confirmAction('Деактивировать поставщика в каталоге этой компании? История документов сохранится.'))) return;
    const res = await fetch(API + '/suppliers/' + supplier.id, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, relationshipVersion: supplier.relationshipVersion, status: 'Неактивный' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { alert(data.detail || 'Не удалось деактивировать поставщика'); return; }
    await refreshData();
  };

  const saveRequest = () => runRequestCreation(async (markCreated) => {
    const companyId = requireSelectedCompanyForWrite();
    if (!companyId) return;
    const requestPackages = getProjectWorkPackageOptions(newRequest.project);
    const defaultWorkPackage = newRequest.workPackage || (requestPackages.length === 1 ? requestPackages[0] : '');
    const validItems = newRequest.items
      .filter(i => i.materialName && i.quantity)
      .map(i => ({ ...i, workPackage: i.workPackage || defaultWorkPackage }));
    if (!validItems.length || !newRequest.project) return;
    const projectId = exactProjectId(newRequest.project, companyId);
    if (projectId === undefined) return;
    const itemsPayload = validItems.map(item => ({
      materialName: item.materialName,
      quantity: Number(item.quantity),
      unit: item.unit || 'шт',
      workPackage: item.workPackage || '',
    }));
    const itemPackages = Array.from(new Set(itemsPayload.map(i => i.workPackage || 'Основная')));
    if (itemPackages.length > 1) {
      alert('В одной заявке нельзя смешивать разные разделы сметы: ' + itemPackages.join(', ') + '. Создайте отдельные заявки.');
      return;
    }
    const requestPackage = Array.from(new Set(itemsPayload.map(i => i.workPackage).filter(Boolean))).length === 1
      ? itemsPayload.find(i => i.workPackage)?.workPackage || ''
      : '';
    const res = await fetch(API + '/supply-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        materialName: itemsPayload[0].materialName,
        quantity: itemsPayload[0].quantity,
        unit: itemsPayload[0].unit,
        items: itemsPayload,
        workPackage: requestPackage,
        companyId,
        projectId,
        project: newRequest.project,
        deliveryAddress: newRequest.deliveryAddress || '',
        ...(['директор','зам_директора','главный_инженер','снабженец'].includes(companyContext?.selectedCompany?.role || user?.role)
          && newRequest.deliveryWarehouseTarget === 'main' && newRequest.project !== 'Основной склад'
          ? {deliveryWarehouseTarget:'main'} : {}),
        createdBy: currentUser.name || '',
        date: new Date().toISOString().split('T')[0],
        notes: newRequest.notes,
        selectedSuppliers: newRequest.selectedSuppliers,
        category: newRequest.category || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.detail || data.error) {
      alert('Не удалось создать заявку: ' + (data.detail || data.error || res.status));
      return;
    }
    if (!Number.isInteger(data.id) || data.id <= 0) {
      throw new Error('request_creation_unconfirmed');
    }
    markCreated();
    setNewRequest(createRequestForm());
    setShowForm(false);
    const supplierIds = (newRequest.selectedSuppliers || []).filter(Boolean);
    const approvalComplete = Boolean(data.prorabConfirmedAt && data.directorApprovedAt);
    if (data.outsideEstimate) {
      notify('Заявка вне сметы ждёт решения директора.', 'supply');
    } else if (Array.isArray(data.notifications)) {
      notify('Заявка создана. ' + supplyNotificationSummary(data), 'supply');
    } else if (data.status === 'КП запрошены') {
      notify('Запросы КП созданы для поставщиков категории.', 'supply');
    } else if (!approvalComplete) {
      notify('Заявка создана и ожидает одного подтверждения. Запрос КП поставщикам пока не создавался.', 'supply');
    } else if (canDispatch && supplierIds.length > 0 && data.id && data.status === 'Утверждена') {
      const kpRes = await fetch(API + '/supply-requests/' + data.id + '/request-kp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplierIds, aiRecommendedIds: [], companyId }),
      });
      const kpData = await kpRes.json().catch(() => ({}));
      if (!kpRes.ok || kpData.detail || kpData.error) {
        alert('Заявка создана, но запрос КП не подтверждён: ' + (kpData.detail || kpData.error || kpRes.status));
      } else {
        notify(supplyNotificationSummary(kpData), 'supply');
      }
    } else {
      notify('Заявка создана внутри снабжения. Поставщикам не отправлена. ' + nextDispatchStep, 'supply');
    }
    await refreshCreatedRequests();
  });

  const createSupplyReq = () => runRequestCreation(async (markCreated) => {
    const companyId = requireSelectedCompanyForWrite();
    if (!companyId) return;
    const valid = (newSupplyReq.items || []).filter(i => i.materialName && Number(i.quantity) > 0);
    if (!valid.length || !newSupplyReq.project) {
      alert('Заполните хотя бы одну строку (материал + кол-во) и выберите объект');
      return;
    }
    const projectId = exactProjectId(newSupplyReq.project, companyId);
    if (projectId === undefined) return;
    const requestPackages = getProjectWorkPackageOptions(newSupplyReq.project);
    const defaultWorkPackage = newSupplyReq.workPackage || (requestPackages.length === 1 ? requestPackages[0] : '');
    const itemsPayload = valid.map(it => ({
      materialName: it.materialName,
      quantity: Number(it.quantity),
      unit: it.unit || 'шт',
      workPackage: it.workPackage || defaultWorkPackage || '',
    }));
    const itemPackages = Array.from(new Set(itemsPayload.map(it => it.workPackage || 'Основная')));
    if (itemPackages.length > 1) {
      alert('В одной заявке нельзя смешивать разные разделы сметы: ' + itemPackages.join(', ') + '. Создайте отдельные заявки.');
      return;
    }
    const requestPackage = Array.from(new Set(itemsPayload.map(it => it.workPackage).filter(Boolean))).length === 1
      ? itemsPayload.find(it => it.workPackage)?.workPackage || ''
      : '';
    const r = await fetch(API + '/supply-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        materialName: itemsPayload[0].materialName,
        quantity: itemsPayload[0].quantity,
        unit: itemsPayload[0].unit,
        items: itemsPayload,
        workPackage: requestPackage,
        companyId,
        projectId,
        project: newSupplyReq.project,
        createdBy: currentUser.name || '',
        date: new Date().toISOString().split('T')[0],
        notes: newSupplyReq.notes || '',
        category: newSupplyReq.category || '',
        urgency: newSupplyReq.urgency || 'обычная',
        requestedByRole: currentUser.role || '',
        requestedById: currentUser.id || null,
        selectedSuppliers: [],
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.detail || data.error) {
      let err = '';
      try { err = data.detail || data.error || ''; } catch (_) {}
      alert('Не удалось создать заявку' + (err ? ': ' + err : ''));
      return;
    }
    if (!Number.isInteger(data.id) || data.id <= 0) {
      throw new Error('request_creation_unconfirmed');
    }
    markCreated();
    setNewSupplyReq({ items: [{ materialName: '', quantity: '', unit: 'шт', workPackage: '' }], project: '', urgency: 'обычная', notes: '', category: '' });
    setShowSupplyForm(false);
    if (data.outsideEstimate) {
      notify('Заявка вне сметы ждёт решения директора.', 'supply');
      await refreshCreatedRequests();
      return;
    }
    const msg = valid.length > 1
      ? ('Заявка из ' + valid.length + ' позиций — объект ' + newSupplyReq.project)
      : ('Заявка «' + valid[0].materialName + '» — объект ' + newSupplyReq.project);
    if (['мастер', 'субподрядчик', 'бригадир'].includes(currentUser.role)) {
      await refreshCreatedRequests();
      return;
    } else if (data.status === 'КП запрошены') {
      notify(msg + ' — запросы КП созданы для поставщиков категории.', 'supply');
    } else if (canDispatch && data.status === 'Утверждена') {
      notify(msg + ' — утверждена. Выберите поставщиков для запроса КП.', 'supply');
      await refreshCreatedRequests();
      await openRequestKpModal(data.id);
      return;
    } else if (currentUser.role !== 'прораб') {
      notify(msg + ' — создана. После утверждения система запросит КП у всех активных поставщиков указанной категории. Если совпадений нет, потребуется ручной запрос. ' + nextDispatchStep, 'supply');
    }
    await refreshCreatedRequests();
  });

  const fetchPriceHint = async (name) => {
    const role = companyContext?.selectedCompany?.role || user?.role;
    if (!['директор', 'зам_директора', 'снабженец', 'бухгалтер'].includes(role)) return;
    const key = (name || '').trim();
    if (!key || key.length < 2 || priceHints[key]) return;
    try {
      const res = await fetch(API + '/material-price-history?material=' + encodeURIComponent(key));
      if (!res.ok) return;
      const data = await res.json();
      setPriceHints(prev => ({ ...prev, [key]: data }));
    } catch (_) {}
  };
  const updateRequest = async (id, body, expectedStatuses) => {
    let data;
    try {
      const response = await fetch(API + '/supply-requests/' + id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      data = await response.json();
      if (!response.ok || data?.ok === false || data?.detail || data?.error ||
          String(data?.id) !== String(id) || !expectedStatuses.includes(data?.status)) {
        const reason = data?.detail || data?.error;
        alert(typeof reason === 'string' && reason ? reason : 'Сервер не подтвердил изменение заявки. Сверьте её статус.');
        return false;
      }
    } catch {
      alert('Нет подтверждения от сервера. Проверьте статус заявки перед повтором.');
      return false;
    }
    if (body.action !== 'cancel') showApproved(data);
    try {
      await refreshData('supply');
    } catch {
      alert('Изменение сохранено. Не удалось обновить список заявок. Обновите страницу.');
    }
    return true;
  };

  const approveRequest = (id, action) => updateRequest(id, {
    action, userId: currentUser.id || null, userName: currentUser.name || '',
  }, ['Утверждена', 'КП запрошены']);
  const confirmSupplyAsProrab = id => approveRequest(id, 'confirm_prorab');
  const approveSupplyAsDirector = id => approveRequest(id, 'approve_director');

  const rejectSupply = async (id) => {
    if (!supplyRejectReason.trim()) { alert('Укажите причину отказа'); return; }
    try {
      const response = await fetch(API + '/supply-requests/' + id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', rejectReason: supplyRejectReason }),
      });
      const data = await response.json();
      if (!response.ok || data?.detail || data?.error || String(data?.id) !== String(id)
          || data?.status !== 'Отклонена') {
        const reason = data?.detail || data?.error;
        alert(typeof reason === 'string' ? reason : 'Отклонение заявки не подтверждено. Сверьте статус заявки.');
        return false;
      }
    } catch {
      alert('Нет подтверждения от сервера. Проверьте статус заявки перед повтором.');
      return false;
    }
    setSupplyRejectId(null);
    setSupplyRejectReason('');
    notify('Заявка отклонена', 'supply');
    await refreshData();
    return true;
  };

  const cancelSupply = async (id, reason) => {
    if (!reason && !(await confirmAction('Отменить заявку?'))) return false;
    return updateRequest(id, { action: 'cancel', reason }, ['Отменена']);
  };

  const loadSupplyStockCheck = async (id) => {
    setSupplyStockCheck(null);
    setSupplyAiText('');
    try {
      const r = await fetch(API + '/supply-requests/' + id + '/stock-check');
      const data = await r.json();
      setSupplyStockCheck(data);
    } catch (_) {
      setSupplyStockCheck({ error: 'Не удалось загрузить' });
    }
  };

  const askSupplyAi = async (req, stock) => {
    setSupplyAiLoading(true);
    setSupplyAiText('');
    try {
      if (String(req.id) !== String(stock.requestId) || !stock.itemChecks?.length) {
        setSupplyAiText('Обновите проверку склада для этой заявки.');
        return;
      }
      const prompt = 'Проверка по строкам заявки. ' + stock.itemChecks.map(item =>
        item.materialName + ' (' + item.workPackage + '), единица ' + item.unit +
        ', нужно ' + item.needed + ', доступно ' + item.available + ', дефицит ' + item.shortage
      ).join('; ') + '. Не суммируй разные строки. Укажи, что можно взять со склада и что нужно докупить.'
        + (stock.projectBudget > 0 ? ' Оценка использования бюджета ' + Math.round(stock.budgetRiskPercent || 0) + '%.' : '');
      const r = await fetch(API + '/ai-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], skipContext: true }),
      });
      const data = await r.json();
      setSupplyAiText(r.ok && data?.response ? data.response : 'Совет недоступен. Проверьте остатки по строкам.');
    } catch (_) {
      setSupplyAiText('Ошибка вызова AI');
    } finally {
      setSupplyAiLoading(false);
    }
  };

  const openRequestKpModal = async (requestId, source) => {
    setShowRequestKpModal(requestId);
    setSuggestedSuppliers(null);
    setSelectedSupplierIds([]);
    setRequestKpLoading(true);
    try {
      const r = await fetch(API + '/supply-requests/' + requestId + '/suggest-suppliers');
      const data = await r.json();
      if (!r.ok || data.error) {
        setSuggestedSuppliers({ suppliers: [], error: data.detail || data.error || 'Не удалось загрузить поставщиков' });
      } else {
        // A campaign can offer a shortcut. It cannot change supplier ranking or selection.
        const linked=source?.ticket && source.companyId===selectedCompanyId &&
          data.requestId===requestId && data.suppliers?.some(s=>s.id===source.supplierId && !s.alreadyRequested);
        setSuggestedSuppliers(linked?{...data,marketingSource:{...source,requestId}}:data);
      }
    } catch (_) {
      setSuggestedSuppliers({ suppliers: [], error: 'Не удалось загрузить' });
    }
    setRequestKpLoading(false);
  };

  const sendKpRequest = async (responseDueAt, supplierItems, source, allowGuestQuote = false) => {
    if (!showRequestKpModal || selectedSupplierIds.length === 0) { alert('Выберите хотя бы одного поставщика'); return; }
    const companyId = requireSelectedCompanyForWrite();
    if (!companyId) return;
    if(source && (source.companyId!==companyId || source.requestId!==showRequestKpModal ||
        !selectedSupplierIds.includes(source.supplierId)))return {error:'Обновите заявку и поставщика.'};
    const attribution=source?{marketingSource:{ticket:source.ticket,supplierId:source.supplierId,accepted:true}}:{};
    const r = await fetch(API + '/supply-requests/' + showRequestKpModal + '/request-kp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(source?{'X-Company-Id':String(companyId),'X-Company-Mode':'company'}:{}) },
      body: JSON.stringify({ ...attribution, supplierIds: selectedSupplierIds, aiRecommendedIds: [], companyId, ...(supplierItems ? {supplierItems} : {}), ...(allowGuestQuote ? {allowGuestQuote:true} : {}), ...(typeof responseDueAt==='string' ? {responseDueAt} : {}) }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.detail || data.error) {
      return {error:typeof data.detail==='string' ? data.detail : data.error || 'Запрос КП отклонён. Проверьте позиции заявки.'};
    }
    notify(supplyNotificationSummary(data), 'supply');
    setShowRequestKpModal(null);
    setSelectedSupplierIds([]);
    setSuggestedSuppliers(null);
    await refreshData('supply');
  };

  const selectSupplierOffer = async (offerId, itemPositions, options = {}) => {
    const pending = offerSelectionRef.current.get(offerId);
    if (pending) return pending;
    const run = (async () => {
      if (!itemPositions && !options.skipConfirm && !(await confirmAction('Выбрать это КП? Остальные КП по этой заявке будут отклонены.'))) return false;
      const unconfirmed = 'Сервер не подтвердил выбор КП. Обновите заявку и проверьте статус перед повтором.';
      const fail = reason => {
        if (itemPositions) throw new Error(reason);
        alert('Не удалось утвердить КП: ' + reason);
        return false;
      };
      let response;
      try {
        response = await fetch(API + '/supplier-offers/' + offerId, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'select', ...(itemPositions ? {itemPositions} : {}) }),
        });
      } catch (_) {
        return fail(unconfirmed);
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data?.detail || data?.error) {
        return fail(data?.detail || data?.error || String(response.status));
      }
      if (Number(data?.id) !== Number(offerId) || data?.status !== 'Утверждено') {
        return fail(unconfirmed);
      }
      notify(data?.idempotent ? 'Заказ по этому КП уже создан' : 'КП утверждено', 'supply');
      await refreshData();
      return true;
    })();
    offerSelectionRef.current.set(offerId, run);
    try {
      return await run;
    } finally {
      if (offerSelectionRef.current.get(offerId) === run) offerSelectionRef.current.delete(offerId);
    }
  };

  const rejectSupplierOffer = async (offerId) => {
    if (!(await confirmAction('Отклонить это КП?'))) return;
    if (!await checkedWrite(API + '/supplier-offers/' + offerId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reject' }),
    })) return false;
    await refreshData();
  };

  const withdrawSupplierOffer = async (offerId, label = 'Отозвать КП?') => {
    if (!(await confirmAction(label))) return;
    const r = await fetch(API + '/supplier-offers/' + offerId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'withdraw' }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.detail || data.error) {
      alert('Не удалось отозвать КП: ' + (data.detail || data.error || r.status));
      return;
    }
    notify('КП отозвано', 'supply');
    await refreshData();
  };

  const runCompareKp = async (reqId) => {
    setCompareLoadingReqId(reqId);
    try {
      const r = await fetch(API + '/supply-requests/' + reqId + '/compare-kp');
      const data = await r.json();
      setCompareResultByReq(prev => ({ ...prev, [reqId]: r.ok ? data : { error: typeof data.detail === 'string' ? data.detail : 'Не удалось получить сравнение КП' } }));
    } catch (e) {
      setCompareResultByReq(prev => ({ ...prev, [reqId]: { error: 'Не удалось получить сравнение' } }));
    }
    setCompareLoadingReqId(null);
  };

  const createInvoiceFromOffer = async (offerId, options = {}) => {
    const draft = options.draft === true;
    const vat = String(newOfferInvoice.vatAmount ?? '').trim();
    if (!draft && options.vatIncluded === true && !vat) {
      alert('В КП указан НДС. Заполните сумму НДС из счёта.');
      return;
    }
    if (!draft && options.vatIncluded === true && process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED === 'true'
        && options.quoteItems?.length > 1) {
      const taxes = newOfferInvoice.lineTaxes || [];
      const positions = new Set(options.quoteItems.map((row, index) => row.quotePosition ?? index));
      const cents = value => {
        const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
        return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : NaN;
      };
      let sum = 0;
      for (const row of taxes) {
        if (!positions.delete(row.sourceOfferPosition)) {
          alert('Сверьте позиции НДС с текущим КП.');
          return;
        }
        sum += cents(row.vatAmount);
      }
      if (taxes.length !== options.quoteItems.length || positions.size || sum !== cents(vat)) {
        alert('Укажите НДС по каждой позиции, включая нулевой. Сумма должна совпасть с НДС счёта.');
        return;
      }
    }
    if (!draft && options.vatIncluded === true && vat && Number(vat) === 0 &&
        !(await confirmAction('В КП указан НДС. Подтверждаете нулевую сумму НДС в счёте?'))) return;
    if (!draft && options.vatIncluded === false && Number(vat) > 0) {
      alert('КП без НДС. Сверьте сумму налога со счётом.');
      return;
    }
    if (!newOfferInvoice.invoiceNumber || !newOfferInvoice.amount) { alert('Заполните номер счёта и сумму'); return; }
    const contractRequired=process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED==='true';
    if(!draft && contractRequired && (!Number.isSafeInteger(newOfferInvoice.contractVersionId) || newOfferInvoice.contractVersionId<=0 || newOfferInvoice.contractOfferId!==offerId)) {
      alert('Выберите проверенную версию договора для этого КП');return;
    }
    const r = await fetch(API + '/supplier-offers/' + offerId + '/create-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(draft ? {status: 'Черновик'} : {}),
        ...(contractRequired && !draft ? {contractVersionId:newOfferInvoice.contractVersionId}:{}),
        invoiceNumber: newOfferInvoice.invoiceNumber,
        invoiceDate: newOfferInvoice.invoiceDate,
        amount: String(newOfferInvoice.amount),
        vatAmount: vat || (options.vatIncluded === false ? '0' : ''),
        ...(process.env.REACT_APP_SUPPLIER_VAT_RECEIPTS_ENABLED==='true' && newOfferInvoice.lineTaxes
          ? {lineTaxes:newOfferInvoice.lineTaxes} : {}),
        description: newOfferInvoice.description,
        fileUrl: newOfferInvoice.fileUrl,
      }),
    });
    const data = await r.json();
    if (!r.ok || data.detail || data.error) {
      alert('Ошибка: ' + (data.detail || data.error || 'не удалось выставить счёт'));
      return;
    }
    notify(draft ? 'Черновик счёта сохранён' : 'Счёт выставлен — передан на проверку и утверждение', 'supply');
    setInvoicingOfferId(null);
    setNewOfferInvoice(createOfferInvoiceForm({}, businessZone));
    await refreshData();
  };

  const createShipmentFromOffer = async (offer) => {
    const items = shipmentForm.shippedItems;
    const values = items ? items.map(item=>item.shippedQuantity) : [shipmentForm.shippedQuantity];
    if (values.some(value=>value==='' || !Number.isFinite(Number(value)) || Number(value)<0) || !values.some(value=>Number(value)>0)) {
      alert('Укажите положительное количество хотя бы для одной позиции; 0 — пропустить');
      return false;
    }
    try {
      const r = await fetch(API + '/supplier-offers/' + offer.id + '/ship', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: shipmentForm.requestId,
          ...(items ? {shippedItems:items.map(item=>({materialName:item.materialName,unit:item.unit,workPackage:item.workPackage,shippedQuantity:Number(item.shippedQuantity)}))} : {shippedQuantity:Number(shipmentForm.shippedQuantity)}),
          waybillNumber: shipmentForm.waybillNumber, waybillDate: shipmentForm.waybillDate,
          vehicleNumber: shipmentForm.vehicleNumber, driverName: shipmentForm.driverName,
          documentUrl: shipmentForm.documentUrl, photoUrl: shipmentForm.photoUrl,
        }),
      });
      const data = await r.json();
      if (!r.ok || data.detail || data.error) { alert('Ошибка: ' + (data.detail || data.error || 'не удалось отгрузить')); return false; }
      notify('Партия отгружена — ждёт приёмки', 'delivery');
      setShippingOfferId(null);
      setShipmentForm(createShipmentForm({}, businessZone));
      try {
        await refreshData();
      } catch {
        alert('Партия отгружена, но список не обновился. Обновите страницу; повторно создавать отгрузку не нужно.');
      }
      return true;
    } catch {
      alert('Не удалось подтвердить отгрузку. Повторите отправку этой формы: сохранённая партия не продублируется.');
      return false;
    }
  };

  const receiveSupplyDelivery = async (delivery) => {
    if (!receiveForm.receivedQuantity && receiveForm.receivedQuantity !== 0) { alert('Укажите принятое количество'); return; }
    const r = await fetch(API + '/supply-deliveries/' + delivery.id + '/receive', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        receivedQuantity: Number(receiveForm.receivedQuantity),
        qualityStatus: receiveForm.qualityStatus,
        qualityNotes: receiveForm.qualityNotes,
        photoUrl: receiveForm.photoUrl,
        claimDescription: receiveForm.claimDescription,
        receivedBy: currentUser.name || '',
      }),
    });
    const data = await r.json();
    if (data.detail || data.error) { alert('Ошибка: ' + (data.detail || data.error)); return; }
    notify((data.claimId ? 'Приёмка с претензией' : 'Поставка принята') + (data.invoiceId ? ' · создана накладная #' + data.invoiceId : ''), 'delivery');
    setReceivingDeliveryId(null);
    setReceiveForm({ receivedQuantity: '', qualityStatus: 'Принято', qualityNotes: '', photoUrl: '', claimDescription: '' });
    await refreshData();
  };

  const runDeliveryAiCheck = async (delivery, parsedItems = []) => {
    setDeliveryAiLoadingId(delivery.id);
    try {
      const r = await fetch(API + '/supply-deliveries/' + delivery.id + '/ai-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parsedItems }),
      });
      const data = await r.json();
      setDeliveryAiResultById(prev => ({ ...prev, [delivery.id]: data.result || 'AI не ответил' }));
    } catch (e) {
      setDeliveryAiResultById(prev => ({ ...prev, [delivery.id]: 'AI-сверка не сработала' }));
    }
    setDeliveryAiLoadingId(null);
  };

  const saveOffer = async (requestId) => {
    if (!newOffer.supplierId || !newOffer.pricePerUnit || !newOffer.deliveryDays) {
      alert('Заполните все поля включая срок поставки');
      return;
    }
    const req = supplyRequests.find(r => r.id === requestId);
    if (!await checkedWrite(API + '/supplier-offers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId,
        supplierId: Number(newOffer.supplierId),
        pricePerUnit: Number(newOffer.pricePerUnit),
        totalPrice: Number(newOffer.pricePerUnit) * (req ? req.quantity : 1),
        deliveryDays: Number(newOffer.deliveryDays),
        notes: newOffer.notes,
      }),
    })) return false;
    await refreshData();
    setNewOffer(createSupplierOfferForm());
  };

  const approveOffer = async (offer) => selectSupplierOffer(offer.id, undefined, { skipConfirm: true });

  return {
    approveOffer,
    approveSupplyAsDirector,
    askSupplyAi,
    cancelRequest: cancelSupply,
    cancelSupply,
    confirmSupplyAsProrab,
    createInvoiceFromOffer,
    createShipmentFromOffer,
    createSupplyReq,
    deleteSupplier,
    fetchPriceHint,
    loadSupplyStockCheck,
    openRequestKpModal,
    receiveSupplyDelivery,
    rejectSupplierOffer,
    rejectSupply,
    runCompareKp,
    runDeliveryAiCheck,
    saveOffer,
    saveRequest,
    saveSupplier,
    selectSupplierOffer,
    sendKpRequest,
    withdrawSupplierOffer,
  };
};
