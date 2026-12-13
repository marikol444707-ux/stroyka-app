import React from 'react';
import { formatRub } from '../utils/formatMoney';

export default function EstimateItemGroupHeader({title, emoji, count, total, accent}) {
  return (
    <div style={{padding:'6px 10px',backgroundColor:accent+'15',borderRadius:'6px',display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px',borderLeft:'3px solid '+accent}}>
      <b style={{color:accent,fontSize:'12px'}}>{emoji+' '+title+' ('+count+')'}</b>
        {total != null && <b style={{color:accent,fontSize:'12px'}}>{formatRub(total)}</b>}
    </div>
  );
}
