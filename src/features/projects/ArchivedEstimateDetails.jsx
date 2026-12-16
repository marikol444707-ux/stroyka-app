import React from 'react';
import {estimateItemTotal} from '../../utils/estimateUtils';
import {formatRub} from '../../utils/formatMoney';

// Keep the project archive independent of the working estimate editor and its autosave.
export default function ArchivedEstimateDetails({estimate, API, C, fmtMeasure, showPrices}) {
  const [open,setOpen]=React.useState(false);
  const [detail,setDetail]=React.useState(null);
  const [failed,setFailed]=React.useState(false);
  const needsDetail = estimate.sectionsLoaded===false || !Array.isArray(estimate.sections);
  React.useEffect(()=>{
    if (!open || !needsDetail) return undefined;
    let active=true;
    setFailed(false);
    setDetail(null);
    fetch(API+'/estimates/'+estimate.id).then(response=>{
      if (!response.ok) throw new Error();
      return response.json();
    }).then(data=>{
      if (Number(data.id)!==Number(estimate.id) || data.sectionsLoaded===false ||
          (estimate.companyId && Number(data.companyId)!==Number(estimate.companyId)) ||
          (estimate.projectId && Number(data.projectId)!==Number(estimate.projectId)) ||
          !Array.isArray(data.sections)) throw new Error();
      if (active) setDetail(data);
    }).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  }, [open,needsDetail,API,estimate.id,estimate.companyId,estimate.projectId]);
  const source = needsDetail ? detail : estimate;
  return <div style={{marginTop:8,fontSize:13}}>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}
      style={{cursor:'pointer',background:'none',color:C.accent,padding:'6px 0',border:0}}>
      {open?'Скрыть позиции':'Открыть смету для просмотра'}
    </button>
    {open && (!source ? <p>{failed?'Не удалось открыть позиции сметы':'Загружаем смету…'}</p>
      : <div style={{maxHeight:420,overflow:'auto'}}>
        {!source.sections.length && <p>В смете нет позиций.</p>}
        {source.sections.map((section,i)=><section key={section.id ?? i}>
          <h4 style={{margin:'8px 0'}}>{section.name}</h4>
          {(section.items||[]).map((item,j)=><div key={item.id ?? j}
            style={{display:'flex',gap:12,justifyContent:'space-between',padding:'6px 0',borderBottom:'1px solid '+C.border,flexWrap:'wrap'}}>
            <span>{item.name}</span>
            <span>{fmtMeasure(item.quantity,item.unit)}{showPrices?' · '+formatRub(estimateItemTotal(item)):''}</span>
          </div>)}
        </section>)}
      </div>)}
  </div>;
}
