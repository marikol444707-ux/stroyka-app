import React from 'react';
import SubmitButton from './common/SubmitButton';

function projectNotice(company, status) {
  if (company?.loading) return {title: 'Загружаем компанию…'};
  if (company?.error) return {
    title: 'Не удалось определить компанию.',
    hint: 'Проверьте подключение и выбор компании.',
  };
  if (company?.mode && (company.mode !== 'company' || !(Number(company.selectedCompanyId) > 0))) {
    return {title: 'Выберите компанию, чтобы увидеть объекты.'};
  }
  if (status === 'unavailable') return {title: 'Не удалось подтвердить доступ к компании.'};
  if (status === 'noRefresh') return {
    title: 'Нет доступных активных объектов.',
    hint: 'Проверьте выбранную компанию и доступ к объекту.',
  };
  if (status === 'loading') return {title: 'Загружаем объекты…'};
  if (status === 'idle') return {title: 'Список объектов ещё не загружен.', retry: true};
  if (status === 'error') return {
    title: 'Не удалось загрузить объекты.',
    hint: 'Проверьте подключение и обновите список.',
    retry: true,
  };
  return {
    title: 'Нет доступных активных объектов.',
    hint: 'Архивные и завершённые объекты здесь не показываются. Проверьте компанию и попросите руководителя проверить назначение на объект.',
    retry: true,
  };
}

export default function WarehouseProjectEmpty({companyContext, warehouseProjectsStatus, refreshData, C = {}, btnG}) {
  const {title, hint, retry} = projectNotice(companyContext, warehouseProjectsStatus);
  const canRefresh = retry && companyContext?.mode === 'company'
    && Number(companyContext.selectedCompanyId) > 0 && typeof refreshData === 'function';
  return <div style={{padding: 12, border: '1px solid ' + (C.border || '#ddd'), borderRadius: 8, minWidth: 0, overflowWrap: 'anywhere'}}>
    <p role="status" style={{margin: 0, color: C.text, fontSize: 13, lineHeight: 1.45}}>
      <b>{title}</b>{hint && ' ' + hint}
    </p>
    {canRefresh && <SubmitButton onClick={() => refreshData('warehouse')} pendingLabel="Обновляем список…"
      style={{...btnG, marginTop: 8, maxWidth: '100%', whiteSpace: 'normal'}}>Обновить список объектов</SubmitButton>}
  </div>;
}
