import { checkedWrite } from '../../utils/checkedWrite';
import { confirmAction } from '../../utils/actionDialogs';
import {
  createChecklistForm,
  createDoorForm,
  createPrescriptionForm,
  createProjectStageForm,
  createRoomForm,
  createWeatherForm,
  createWindowForm,
} from './projectOperationInitialForms';
import { writePrivateJson } from '../app-shell/privateBrowserStorage';
import { createWarehouseForm } from '../warehouse/warehouseInitialForms';

export function createProjectOperationActions({
  API,
  CHECKLIST_TEMPLATES,
  EMPTY_ESTIMATE_CHANGE,
  companyReqForm,
  customRoomTypes,
  draftRoomDoors,
  draftRoomWindows,
  editingItem,
  loadChecklistItems,
  newChecklist,
  newDoor,
  newPrescription,
  newRoom,
  newStage,
  newUnexpected,
  newWarehouse,
  newWeather,
  newWindow,
  notify,
  refreshData,
  roomDoors,
  roomWindows,
  setCustomRoomTypes,
  setDraftRoomDoors,
  setDraftRoomWindows,
  setEditingDoor,
  setEditingItem,
  setEditingWindow,
  setExpandedRoom,
  setNewChecklist,
  setNewDoor,
  setNewPrescription,
  setNewRoom,
  setNewStage,
  setNewUnexpected,
  setNewWarehouse,
  setNewWeather,
  setNewWindow,
  setRoomDoors,
  setRoomWindows,
  setShowForm,
  setShowRoomForm,
  setTbJournal,
  saveCompanyRecord,
  toNum,
  user,
}) {
  const saveRoom = async () => {
    if (!newRoom.name || !newRoom.project) return;
    const baseRoomTypes = ['Комната', 'Кабинет', 'Коридор', 'Санузел', 'Кухня', 'Балкон', 'Лестница', 'Холл', 'Техническое'];
    const roomType = newRoom.roomType && newRoom.roomType !== 'Другое' ? newRoom.roomType : 'Комната';
    const projectId = Number(newRoom.projectId);
    const data = {
      project: newRoom.project,
      ...(projectId > 0 ? {projectId} : {}),
      name: newRoom.name,
      floor: Number(newRoom.floor) || 1,
      liter: newRoom.liter || '',
      roomType,
      floorArea: Number(newRoom.floorArea) || 0,
      wallArea: Number(newRoom.wallArea) || 0,
      ceilingArea: Number(newRoom.ceilingArea) || 0,
      height: Number(newRoom.height) || 0,
      ceilingType: newRoom.ceilingType,
      wallMaterial: newRoom.wallMaterial,
      floorMaterial: newRoom.floorMaterial,
      windows: 0,
      doors: 0,
      photoUrl: newRoom.photoUrl || '',
      notes: newRoom.notes,
    };
    let createdRoomId = null;
    if (editingItem) {
      if (!await checkedWrite(API + '/rooms/' + editingItem.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })) return false;
      createdRoomId = editingItem.id;
    } else {
      if (roomType && !baseRoomTypes.includes(roomType)) {
        const updated = [...new Set([...customRoomTypes, roomType])];
        setCustomRoomTypes(updated);
        writePrivateJson('customRoomTypes', updated);
      }
      const res = await checkedWrite(API + '/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!res) return false;
      const created = await res.json().catch(() => ({}));
      createdRoomId = created?.id || null;
      if (!createdRoomId) { alert('Сервер не вернул номер помещения. Проверьте список.'); return false; }
      if (createdRoomId) {
        const windowRows = draftRoomWindows.filter(w => Number(w.width || 0) > 0 && Number(w.height || 0) > 0);
        const doorRows = draftRoomDoors.filter(d => Number(d.width || 0) > 0 && Number(d.height || 0) > 0);
        const saved = await Promise.all([
          ...windowRows.map(w => checkedWrite(API + '/room-windows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...w, roomId: Number(createdRoomId) }) })),
          ...doorRows.map(d => checkedWrite(API + '/room-doors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...d, roomId: Number(createdRoomId) }) })),
        ]);
        if (saved.some(result => !result)) {
          await refreshData();
          setDraftRoomWindows(windowRows.filter((_, i) => !saved[i]));
          setDraftRoomDoors(doorRows.filter((_, i) => !saved[i + windowRows.length]));
          alert('Помещение создано. Не все проёмы сохранены. Проверьте их в созданном помещении.');
          return false;
        }
      }
    }
    await refreshData();
    setNewRoom(createRoomForm());
    setDraftRoomWindows([]);
    setDraftRoomDoors([]);
    setEditingItem(null);
    setExpandedRoom(createdRoomId);
    setShowRoomForm(false);
  };

  const deleteRoom = async (id) => {
    if ((await confirmAction('Удалить?'))) {
      if (!await checkedWrite(API + '/rooms/' + id, { method: 'DELETE' })) return false;
      await refreshData();
    }
  };

  const saveOpening = async (kind, record, setRows, editing) => {
    if (!(Number(record.width) > 0 && Number(record.height) > 0)) {
      alert('Укажите ширину и высоту больше нуля.');
      return false;
    }
    const path = API + '/room-' + kind;
    if (!await checkedWrite(path + (editing ? '/' + record.id : ''), {
      method: editing ? 'PUT' : 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(record),
    })) return false;
    try {
      const result = await fetch(path);
      const rows = result.ok && await result.json();
      if (!Array.isArray(rows)) throw new Error();
      setRows(rows);
    } catch {
      alert('Запись сохранена, но список не обновился. Обновите страницу, не добавляйте запись повторно.');
    }
    return true;
  };

  const saveWindow = async roomId => {
    if (!await saveOpening('windows', {...newWindow,roomId:Number(roomId)}, setRoomWindows, false)) return false;
    setNewWindow(createWindowForm({name: 'Окно ' + (roomWindows.filter(item => item.room_id === roomId).length + 2)}));
    return true;
  };

  const updateWindow = async record => {
    if (!await saveOpening('windows', record, setRoomWindows, true)) return false;
    setEditingWindow(null);
    return true;
  };

  const deleteWindow = async id => {
    if (!await confirmAction('Удалить окно из помещения?')) return false;
    if (!await checkedWrite(API + '/room-windows/' + id, {method:'DELETE'})) return false;
    setRoomWindows(rows => rows.filter(item => item.id !== id));
    return true;
  };

  const saveDoor = async roomId => {
    if (!await saveOpening('doors', {...newDoor,roomId:Number(roomId)}, setRoomDoors, false)) return false;
    setNewDoor(createDoorForm({name: 'Дверь ' + (roomDoors.filter(item => item.room_id === roomId).length + 2)}));
    return true;
  };

  const updateDoor = async record => {
    if (!await saveOpening('doors', record, setRoomDoors, true)) return false;
    setEditingDoor(null);
    return true;
  };

  const deleteDoor = async id => {
    if (!await confirmAction('Удалить дверь из помещения?')) return false;
    if (!await checkedWrite(API + '/room-doors/' + id, {method:'DELETE'})) return false;
    setRoomDoors(rows => rows.filter(item => item.id !== id));
    return true;
  };

  const saveWeather = (draft = newWeather) => {
    if (!draft?.projectName || !draft.date || !Number.isSafeInteger(Number(draft.projectId)) || Number(draft.projectId)<=0) return false;
    return (async()=>{
      const saved=await saveCompanyRecord({...draft,kind:'weather',
        temperature:Number(draft.temperature||0),windSpeed:Number(draft.windSpeed||0)});
      if(saved && draft===newWeather) setNewWeather(createWeatherForm());
      return saved;
    })();
  };

  const saveTbEntry = async (data, { onError } = {}) => {
    const payload = {
      projectId: data.projectId,
      projectName: data.project || data.projectName || '',
      masterName: data.masterName || '',
      instructor: data.instructor || (user ? user.name : ''),
      instructionType: data.type || data.instructionType || 'Первичный инструктаж на рабочем месте',
      program: data.program || '',
      instructionText: data.instructionText || '',
      participants: data.participants || [],
      participantIds:data.participantIds || [],
      repeatOn:data.repeatOn || null,
      photoUrl: data.photoUrl || '',
      date: data.date || new Date().toISOString().split('T')[0],
    };
    try {
      const res = await fetch(API + '/tb-journal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof saved.detail === 'string' ? saved.detail : `Ошибка ${res.status}`);
      if (!saved.id || !saved.companyId || !saved.projectId
          || Number(saved.projectId) !== Number(data.projectId)
          || Number(saved.companyId) !== Number(data.companyId)) {
        throw new Error('Сервер не подтвердил принадлежность записи. Обновите список перед повторным сохранением');
      }
      const entry = { ...saved, project: saved.projectName, type: saved.instructionType };
      setTbJournal(current => [...current.filter(row => row.id !== entry.id || row.companyId !== entry.companyId), entry]);
      return entry;
    } catch (error) {
      if (onError) onError(error);
      else alert('Сохранение инструктажа не подтверждено: ' + error.message);
      return null;
    }
  };

  const saveWarehouse = async () => {
    if (!newWarehouse.name) return;
    if (editingItem) { if (!await checkedWrite(API + '/warehouses/' + editingItem.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newWarehouse) })) return false; }
    else if (!await checkedWrite(API + '/warehouses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newWarehouse) })) return false;
    await refreshData();
    setNewWarehouse(createWarehouseForm());
    setEditingItem(null);
    setShowForm(false);
  };

  const deleteWarehouse = async (id) => {
    if ((await confirmAction('Удалить склад?'))) {
      if (!await checkedWrite(API + '/warehouses/' + id, { method: 'DELETE' })) return false;
      await refreshData();
    }
  };

  const saveCompanyRequisites = async () => {
    const response = await fetch(API + '/company-requisites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(companyReqForm) });
    if (!response.ok) {
      alert('Не удалось сохранить реквизиты');
      return null;
    }
    const saved = await response.json();
    await refreshData();
    alert('Реквизиты сохранены!');
    const {ok: _ok, ...profile} = saved;
    return profile;
  };

  const saveProjectStage = async (projectId, projectName) => {
    if (!newStage.name?.trim() || (newStage.projectId != null && Number(newStage.projectId) !== Number(projectId))
        || (newStage.startDate && newStage.endDate && newStage.endDate < newStage.startDate)) return false;
    if (!await checkedWrite(API + '/project-stages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...newStage, projectId, projectName, progress: Number(newStage.progress) || 0 }) })) return false;
    // A delayed response must not clear a draft opened for a different object.
    setNewStage(prev => prev === newStage ? createProjectStageForm() : prev);
    await refreshData();
    return true;
  };

  const updateStage = async (stage) => {
    if (!await checkedWrite(API + '/project-stages/' + stage.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(stage) })) return false;
    await refreshData();
  };

  const deleteStage = async (id) => {
    if ((await confirmAction('Удалить?'))) {
      if (!await checkedWrite(API + '/project-stages/' + id, { method: 'DELETE' })) return false;
      await refreshData();
    }
  };

  const saveChecklist = async (projectId, projectName) => {
    if (!newChecklist.name) return;
    const res = await fetch(API + '/project-checklists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...newChecklist, projectId, projectName, createdBy: user.name, createdAt: new Date().toISOString().split('T')[0] }) });
    const cl = await res.json();
    if (newChecklist.template && CHECKLIST_TEMPLATES[newChecklist.template]) {
      const items = CHECKLIST_TEMPLATES[newChecklist.template];
      for (let i = 0; i < items.length; i++) {
        if (!await checkedWrite(API + '/checklist-items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checklistId: cl.id, name: items[i], checked: false, orderNum: i }) })) return false;
      }
    }
    await refreshData();
    setNewChecklist(createChecklistForm());
  };

  const toggleChecklistItem = async (item) => {
    if (!await checkedWrite(API + '/checklist-items/' + item.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checked: !item.checked, checkedBy: !item.checked ? user.name : '', checkedAt: !item.checked ? new Date().toISOString().split('T')[0] : '' }) })) return false;
    await loadChecklistItems(item.checklistId);
  };

  const savePrescription = async (projectName) => {
    if (!newPrescription.violation) return;
    if (!await checkedWrite(API + '/prescriptions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...newPrescription, projectName, issuedBy: user.name, issuedByRole: user.role }) })) return false;
    await refreshData();
    setNewPrescription(createPrescriptionForm());
  };

  const saveUnexpectedWork = async (projectName) => {
    if (!newUnexpected.description) return;
    const baseQty = toNum(newUnexpected.baseQuantity);
    const newQty = toNum(newUnexpected.newRequiredQuantity);
    const deltaQty = newUnexpected.changeType === 'Дополнительный объём к строке сметы'
      ? Math.max(0, newQty - baseQty)
      : toNum(newUnexpected.quantity);
    const price = toNum(newUnexpected.price);
    const draft = {...newUnexpected};
    if (draft.roomName) draft.notes=['Помещение — '+draft.roomName,draft.notes].filter(Boolean).join('\n');
    delete draft.roomName;
    delete draft.price;
    delete draft.total;
    const response = await fetch(API + '/unexpected-works', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      ...draft,
      projectName,
      quantity: deltaQty,
      deltaQuantity: deltaQty,
      baseQuantity: baseQty,
      newRequiredQuantity: newQty,
      ...(['директор','зам_директора','сметчик'].includes(user.role) ? {price,total:deltaQty*price} : {}),
      addedBy: user.name,
      addedByRole: user.role
    }) });
    if (!response.ok) {
      alert((await response.json().catch(()=>({}))).detail || 'Не удалось сохранить допработу');
      return;
    }
    notify('Новое изменение к смете: ' + newUnexpected.description, 'unexpected');
    await refreshData();
    setNewUnexpected(EMPTY_ESTIMATE_CHANGE);
  };

  const approveUnexpectedWork = async (work, price, role = user.role) => {
    const confirmOnly = ['прораб','главный_инженер'].includes(role);
    if (!confirmOnly && (!Number.isFinite(Number(price)) || Math.round(Number(price) * 100) <= 0)) {
      alert('Укажите цену');
      return;
    }
    const qty = Number(work.deltaQuantity || work.quantity || 0);
    const total = qty * Number(price);
    const status = work.changeType === 'Исключение объёма' ? 'Утверждено' : 'Утверждено отдельной допработой';
    const approval = await fetch(API + '/unexpected-works/' + work.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(confirmOnly ? {action: 'confirm_site'} : { status, price: Number(price), total, approvedBy: user.name, approvedAt: new Date().toISOString().split('T')[0] }) });
    if (!approval.ok) {
      const failure = await approval.json().catch(() => ({}));
      alert(failure.detail || 'Не удалось утвердить допработу. Проверьте журнал работ.');
      return;
    }
    await refreshData();
  };

  return {
    approveUnexpectedWork,
    deleteDoor,
    deleteRoom,
    deleteStage,
    deleteWarehouse,
    deleteWindow,
    saveChecklist,
    saveCompanyRequisites,
    saveDoor,
    savePrescription,
    saveProjectStage,
    saveRoom,
    saveTbEntry,
    saveUnexpectedWork,
    saveWarehouse,
    saveWeather,
    saveWindow,
    toggleChecklistItem,
    updateDoor,
    updateStage,
    updateWindow,
  };
}
