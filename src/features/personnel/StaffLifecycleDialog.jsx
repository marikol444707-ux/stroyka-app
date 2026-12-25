import React from 'react';
import {
  lifecycleCompanyLabel,
  lifecycleProjectLabel,
  lifecycleRoleLabel,
  lifecycleWarningLines,
} from './staffLifecycle';

const COPY = {
  'disable-login': {
    title: 'Отключить вход',
    confirm: 'Отключить вход',
    body: 'Сотрудник останется в штате, трудовая история, долги и выдачи сохранятся. Вход в эту компанию будет закрыт сразу.',
  },
  dismiss: {
    title: 'Уволить сотрудника',
    confirm: 'Уволить',
    body: 'Карточка останется в истории. Сотрудник не будет числиться в активной команде объектов, вход будет закрыт.',
  },
  restore: {
    title: 'Восстановить сотрудника',
    confirm: 'Восстановить',
    body: 'Статус снова станет активным. Доступ и назначения вернутся в том же объёме, без новых прав.',
  },
};

export default function StaffLifecycleDialog({
  action,
  preview,
  row,
  companyContext,
  roleLabels = {},
  C = {},
  card = {},
  btnG = {},
  btnR = {},
  btnGr = {},
  busy = false,
  previewStatus = 'ready',
  onCancel,
  onConfirm,
}) {
  const copy = COPY[action];
  if (!copy || !row) return null;
  const previewReady = previewStatus === 'ready' && preview;
  const warnings = previewReady ? lifecycleWarningLines(preview) : [];
  return (
    <div role="dialog" aria-modal="true" aria-label={copy.title}
      style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',display:'grid',placeItems:'center',zIndex:1900,padding:16}}
      onKeyDown={event => { if (event.key === 'Escape') onCancel?.(); }}>
      <div style={{...card,backgroundColor:C.bgWhite || 'white',padding:20,maxWidth:480,width:'100%'}}>
        <b>{copy.title}: {row.name}</b>
        <p style={{fontSize:13,color:C.textSec,margin:'8px 0'}}>{copy.body}</p>
        <dl aria-label="Контекст перед подтверждением" style={{display:'grid',gap:8,margin:'0 0 12px'}}>
          <div><dt style={{fontSize:12,color:C.textSec}}>Компания</dt><dd style={{margin:0,fontWeight:600}}>{lifecycleCompanyLabel(preview, companyContext, row.companyId)}</dd></div>
          <div><dt style={{fontSize:12,color:C.textSec}}>Текущие объекты</dt><dd style={{margin:0,fontWeight:600}}>{lifecycleProjectLabel(preview, row)}</dd></div>
          <div><dt style={{fontSize:12,color:C.textSec}}>Полномочия</dt><dd style={{margin:0,fontWeight:600}}>{lifecycleRoleLabel(preview, row, roleLabels)}</dd></div>
        </dl>
        {previewStatus === 'loading' && (
          <p role="status" style={{margin:'0 0 8px',color:C.textSec,fontSize:13}}>Загружаем долги и выдачи сотрудника…</p>
        )}
        {previewStatus === 'error' && (
          <p role="alert" style={{margin:'0 0 8px',color:C.danger,fontSize:13}}>Не удалось загрузить долги и выдачи. Подтверждение недоступно, пока сведения не будут получены.</p>
        )}
        {previewReady && warnings.map(line => (
          <p key={line} role="status" style={{margin:'0 0 8px',color:C.warning || C.danger,fontSize:13}}>{line}</p>
        ))}
        {previewReady && !warnings.length && (
          <p style={{margin:'0 0 8px',color:C.textSec,fontSize:12}}>Незакрытых долгов и выдач по этой карточке не видно. История работ сохранится.</p>
        )}
        <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>
          <button type="button" style={btnG} onClick={onCancel} disabled={busy}>Отмена</button>
          <button type="button" style={action === 'restore' ? btnGr : btnR} onClick={onConfirm} disabled={busy || !previewReady}>
            {busy ? 'Сохраняем…' : copy.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}
