import React from 'react';
import SubmitButton from './common/SubmitButton';

export default function WarehouseProjectEmpty({companyContext, refreshData, C = {}, btnG}) {
  const ready = companyContext?.mode === 'company' && Number(companyContext.selectedCompanyId) > 0
    && !companyContext.loading && !companyContext.error;
  const message = companyContext?.loading
    ? 'Компания загружается. Дождитесь окончания загрузки.'
    : companyContext?.error
      ? 'Не удалось определить выбранную компанию. Проверьте подключение и выбор компании.'
      : companyContext?.mode && companyContext.mode !== 'company'
        ? 'Выберите конкретную компанию, чтобы проверить доступные объекты.'
        : 'Если нужный объект должен быть доступен, проверьте выбранную компанию и статус объекта. Попросите руководителя проверить назначение; список содержит только доступные активные объекты.';
  return <div style={{padding:'12px',border:'1px solid '+(C.border || '#ddd'),borderRadius:8,minWidth:0}}>
    <p role="status" style={{margin:'0 0 8px',color:C.text,fontSize:13,lineHeight:1.45}}>
      <b>Нет доступных активных объектов.</b> {message}
    </p>
    {ready && typeof refreshData === 'function' && <SubmitButton onClick={()=>refreshData('warehouse')}
      pendingLabel="Обновляем список…" style={btnG}>Обновить список объектов</SubmitButton>}
  </div>;
}
