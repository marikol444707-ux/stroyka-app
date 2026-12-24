import React from 'react';
import { formatRub } from '../utils/formatMoney';

export default function EstimateTotalCard({C, card, total, internalTotal}) {
  const showInternal = internalTotal != null;
  return (
    <div style={{...card,padding:'16px',backgroundColor:C.accentLight,border:'1.5px solid '+C.accentBorder,display:'grid',gap:'8px'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <b style={{color:C.text,fontSize:'14px'}}>{showInternal ? 'Договорная стоимость:' : 'ИТОГО по смете:'}</b>
        <b style={{color:C.accent,fontSize:'18px'}}>{formatRub(total)}</b>
      </div>
      {showInternal && (
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <b style={{color:C.text,fontSize:'14px'}}>Внутренняя стоимость:</b>
          <b style={{color:C.text,fontSize:'18px'}}>{formatRub(internalTotal)}</b>
        </div>
      )}
    </div>
  );
}
