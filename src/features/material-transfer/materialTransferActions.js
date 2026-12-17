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
      if (!result.ok || data.ok !== true) {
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
          ...command, projectName:row.project, materialName:row.name, unit:row.unit,
          workPackage:row.workPackage || '', date:new Date().toISOString().split('T')[0],
        }),
      });
      data = await response.json();
    } catch {
      throw new Error('Ответ не получен. Сверьте историю и остаток перед повтором.');
    }
    if (!response.ok || !(preview ? Array.isArray(data?.sources) : data?.ok === true)) {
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
