import SubmitButton from './common/SubmitButton';
import React from 'react';
import { X } from 'lucide-react';

export default function PricelistFromEstimateModal({
  showFromEstimate,
  setShowFromEstimate,
  creatingFromEstimate,
  setCreatingFromEstimate,
  C,
  card,
  inp,
  btnO,
  btnG,
  fromEstimateForm,
  setFromEstimateForm,
  estimatesList,
  API,
  loadAll,
  setSelectedPricelist,
  loadPricelistItems,
}) {
  if (!showFromEstimate) return null;

  const projectNames = Array.from(new Set((estimatesList || []).map(e => e.projectName || 'Без объекта').filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ru'));
  const selectedProject = fromEstimateForm.projectName || '';
  const visibleEstimates = selectedProject
    ? (estimatesList || []).filter(e => (e.projectName || 'Без объекта') === selectedProject)
    : (estimatesList || []);
  const estimatesByProject = visibleEstimates.reduce((acc, est) => {
    const projectName = est.projectName || 'Без объекта';
    if (!acc[projectName]) acc[projectName] = [];
    acc[projectName].push(est);
    return acc;
  }, {});

  const createPricelist = async () => {
    setCreatingFromEstimate(true);
    try{
      const res=await fetch(API+'/pricelists/from-estimate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fromEstimateForm)});
      const raw=await res.text();
      let data={};
      try{data=raw?JSON.parse(raw):{};}catch(e){data={detail:raw||'сервер вернул не JSON'};}
      if(!res.ok||!data.ok){alert('Не удалось создать: '+(data.detail||'ошибка'));setCreatingFromEstimate(false);return;}
      await loadAll();
      const newPl=await fetch(API+'/pricelists').then(r=>r.json()).then(arr=>(Array.isArray(arr)?arr.find(p=>p.id===data.id):null));
      if(newPl){setSelectedPricelist(newPl);await loadPricelistItems(newPl.id);}
      setShowFromEstimate(false);
      setCreatingFromEstimate(false);
      alert('Прайс-лист «'+data.name+'» создан! Работ: '+data.itemsCount+(data.skippedCount?' · пропущено материалов/дублей: '+data.skippedCount:''));
    }catch(e){alert('Ошибка: '+e.message);setCreatingFromEstimate(false);}
  };

  return (
    <div onClick={()=>!creatingFromEstimate&&setShowFromEstimate(false)} style={{boxSizing:'border-box',paddingTop:'var(--safe-top)',paddingRight:'var(--safe-right)',paddingBottom:'var(--safe-bottom)',paddingLeft:'var(--safe-left)',position:'fixed',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(0,0,0,0.5)',zIndex:650,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div onClick={e=>e.stopPropagation()} className='mobile-modal' style={{...card,padding:'22px',width:'480px',margin:'20px',maxHeight:'90vh',overflowY:'auto'}}>
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'4px'}}>
          <span style={{fontSize:'22px'}}>📋</span>
          <b style={{color:C.text,fontSize:'15px'}}>Создать прайс-лист из сметы</b>
        </div>
        <p style={{color:C.textSec,fontSize:'12px',margin:'0 0 14px'}}>В прайс попадут только работы выбранной сметы. Материалы, корректировки и дубли пропускаются, чтобы не смешивать цены работ со снабжением.</p>
        <select
          value={selectedProject}
          onChange={e => setFromEstimateForm({...fromEstimateForm, projectName: e.target.value, estimateId: '', name: ''})}
          style={inp}
        >
          <option value=''>Все объекты</option>
          {projectNames.map(projectName => <option key={projectName} value={projectName}>{projectName}</option>)}
        </select>
        <select value={fromEstimateForm.estimateId} onChange={e=>{const est=(estimatesList || []).find(es=>String(es.id)===e.target.value);setFromEstimateForm({...fromEstimateForm,estimateId:e.target.value,projectName:est?(est.projectName || 'Без объекта'):fromEstimateForm.projectName,name:est?'Прайс из «'+est.name+'»':fromEstimateForm.name});}} style={inp}>
          <option value=''>Выберите смету *</option>
          {Object.entries(estimatesByProject).map(([projectName, rows]) => (
            <optgroup key={projectName} label={projectName}>
              {rows.map(e=><option key={e.id} value={e.id}>{e.workPackage ? e.workPackage + ' · ' : ''}{e.name}</option>)}
            </optgroup>
          ))}
        </select>
        <input placeholder='Название прайс-листа' value={fromEstimateForm.name} onChange={e=>setFromEstimateForm({...fromEstimateForm,name:e.target.value})} style={inp}/>
        <select value={fromEstimateForm.forWho} onChange={e=>setFromEstimateForm({...fromEstimateForm,forWho:e.target.value})} style={inp}>
          <option value=''>Для кого (необязательно)</option>
          {['Общий','Электрики','Сантехники','Каменщики','Отделочники','Кровельщики','Монтажники'].map(r=><option key={r}>{r}</option>)}
        </select>
        <label style={{color:C.textSec,fontSize:'12px',display:'block',marginBottom:'4px'}}>{'Коэффициент: ×'+fromEstimateForm.coefficient}</label>
        <input type='range' min='0.5' max='3' step='0.1' value={fromEstimateForm.coefficient} onChange={e=>setFromEstimateForm({...fromEstimateForm,coefficient:Number(e.target.value)})} style={{width:'100%',marginBottom:'10px',accentColor:C.accent}}/>
        <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'8px',justifyContent:'flex-end',marginTop:'8px'}}>
          <button onClick={()=>setShowFromEstimate(false)} disabled={creatingFromEstimate} style={btnG}><X size={14}/>Отмена</button>
          <SubmitButton disabled={creatingFromEstimate||!fromEstimateForm.estimateId} onClick={createPricelist} style={btnO}>{creatingFromEstimate?'⏳ Создаю...':'✨ Создать'}</SubmitButton>
        </div>
      </div>
    </div>
  );
}
