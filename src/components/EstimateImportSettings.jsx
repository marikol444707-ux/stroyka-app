import React, { useEffect, useState } from 'react';

export default function EstimateImportSettings({
  API,
  companyId,
  inp,
  projects,
  newEstimate,
  setNewEstimate,
  nextEstimateVersionFor,
  estimatePackages,
  canActivate = true,
}) {
  const [aiStatus, setAiStatus] = useState('');
  useEffect(() => {
    if (API == null || typeof fetch !== 'function') return undefined;
    let active = true;
    setAiStatus('Проверяем доступность ИИ…');
    const headers = companyId ? { 'X-Company-Id': String(companyId) } : {};
    fetch(API + '/company/ai-feature', {credentials: 'include', cache: 'no-store', headers})
      .then(async response => {
        if (!response.ok || (response.headers && !response.headers.get('content-type')?.includes('json'))) throw new Error();
        const {enabled} = await response.json();
        if (typeof enabled !== 'boolean') throw new Error();
        if (active) setAiStatus(enabled ? 'ИИ включён' : 'ИИ выключен — распознавание только по формату Гранд Сметы');
      })
      .catch(() => { if (active) setAiStatus('Не удалось получить состояние ИИ. Обновите страницу.'); });
    return () => { active = false; };
  }, [API, companyId]);
  useEffect(() => {
    if (!canActivate && newEstimate.status !== 'Черновик') {
      setNewEstimate((current) => ({...current, status: 'Черновик'}));
    }
  }, [canActivate, newEstimate.status, setNewEstimate]);
  return (
    <>
      {aiStatus && <p role="status">{aiStatus}</p>}
      <select
        value={newEstimate.projectId}
        onChange={e=>{
          const p=projects.find(pr=>pr.id===Number(e.target.value));
          const next={...newEstimate,projectId:e.target.value,projectName:p?p.name:'',name:p?'Смета — '+p.name:''};
          setNewEstimate({...next,version:nextEstimateVersionFor(next)});
        }}
        style={{...inp,maxWidth:'400px'}}
      >
        <option value="">Выберите объект (обязательно)</option>
        {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select
        value={newEstimate.smetaType}
        onChange={e=>{
          const next={...newEstimate,smetaType:e.target.value};
          setNewEstimate({...next,version:nextEstimateVersionFor(next)});
        }}
        style={{...inp,maxWidth:'400px'}}
      >
        <option value="Заказчик">📋 Смета заказчика (полная ЛСР)</option>
        <option value="Работы">👷 Смета работ (для бригады)</option>
        <option value="Материалы">📦 Смета материалов (для закупки)</option>
      </select>
      <select
        value={newEstimate.workPackage||'Основная'}
        onChange={e=>{
          const next={...newEstimate,workPackage:e.target.value};
          setNewEstimate({...next,version:nextEstimateVersionFor(next)});
        }}
        style={{...inp,maxWidth:'400px'}}
      >
        {estimatePackages.map(pkg=><option key={pkg} value={pkg}>📁 {pkg}</option>)}
      </select>
      {canActivate ? (
        <select aria-label="Статус сметы" value={newEstimate.status||'Активная'} onChange={e=>setNewEstimate({...newEstimate,status:e.target.value})} style={{...inp,maxWidth:'400px'}}>
          <option value="Активная">Активная</option>
          <option value="Черновик">Черновик</option>
        </select>
      ) : (
        <input aria-label="Статус сметы" readOnly value="Черновик" style={{...inp,maxWidth:'400px'}}/>
      )}
    </>
  );
}
