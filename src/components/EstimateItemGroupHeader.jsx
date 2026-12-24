import React from 'react';
import { formatRub } from '../utils/formatMoney';

export default function EstimateItemGroupHeader({title, emoji, count, total, internalTotal, accent}) {
  return (
    <div style={{padding:'6px 10px',backgroundColor:accent+'15',borderRadius:'6px',display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px',borderLeft:'3px solid '+accent,gap:'8px',flexWrap:'wrap'}}>
      <b style={{color:accent,fontSize:'12px'}}>{emoji+' '+title+' ('+count+')'}</b>
      <div style={{display:'flex',gap:'10px',alignItems:'center'}}>
        {total != null && <b style={{color:accent,fontSize:'12px'}}>{internalTotal != null ? 'Дог. ' : ''}{formatRub(total)}</b>}
        {internalTotal != null && <b style={{color:accent,fontSize:'12px'}}>{'Внутр. '+formatRub(internalTotal)}</b>}
      </div>
    </div>
  );
}
