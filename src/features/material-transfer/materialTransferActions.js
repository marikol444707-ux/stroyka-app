export const createMaterialTransferActions = ({
  API,
  fmtMeasure,
  notify,
  refreshData,
  setMaterialTransfers,
  alertFn = window.alert,
}) => {
  const confirmMaterialReceipt = async (transferId) => {
    try {
      const result = await fetch(API + '/material-transfers/' + transferId + '/sign', {method: 'PUT'});
      const data = await result.json().catch(() => ({}));
      if (!result.ok || data.ok !== true || data.detail || data.error) {
        alertFn(data.detail || data.error || 'Сервер не подтвердил получение материала.');
        return false;
      }
    } catch {
      alertFn('Ответ сервера не получен. Обновите журнал перед повторной подписью.');
      return false;
    }
    setMaterialTransfers(prev => prev.map(t => t.id === transferId ? {...t, signed: true} : t));
    return true;
  };

  const returnMaterialToProject = async (row, command) => {
    const preview = command.previewOnly === true;
    let response, data;
    try {
      response = await fetch(API + '/material-transfers/return', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          projectId:row.projectId, ...command, projectName:row.project, materialName:row.name, unit:row.unit,
          workPackage:row.workPackage || '', date:new Date().toISOString().split('T')[0],
        }),
      });
      data = await response.json();
    } catch {
      throw new Error('Ответ не получен. Сверьте историю и остаток перед повтором.');
    }
    const validId = id => Number.isSafeInteger(id) && id > 0;
    const confirmed = preview
      ? Array.isArray(data?.sources) && validId(data.companyId) && validId(data.projectId) &&
        (row.companyId == null || Number(row.companyId) === data.companyId) &&
        (row.projectId == null || Number(row.projectId) === data.projectId) && data.returned != null
      : data?.ok === true && Array.isArray(data.historyIds) &&
        data.historyIds.length === (command.returnSources?.length || 1) &&
        data.historyIds.every(validId) && new Set(data.historyIds).size === data.historyIds.length &&
        (data.id == null || data.id === data.historyIds[0]);
    if (!response.ok || !confirmed || data.ok === false || data.detail || data.error) {
      throw new Error(data?.detail || 'Сервер не подтвердил операцию. Обновите остатки.');
    }
    if (preview) return data;
    notify('Материал возвращён на склад объекта. ' + row.name + ' · ' + fmtMeasure(command.quantity, row.unit), 'material');
    try {
      await refreshData();
    } catch {
      notify('Возврат проведён. Обновите страницу для сверки остатков.', 'material');
    }
    return data;
  };

  return {
    confirmMaterialReceipt,
    returnMaterialToProject,
  };
};
