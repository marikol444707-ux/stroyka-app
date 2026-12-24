import React from 'react';
import { Bot } from 'lucide-react';
import { formatRub } from '../utils/formatMoney';

export default function EstimateSectionHeader({C, btnG, sectionName, total, internalTotal, onMarkSectionBasis}) {
  return (
    <div style={{padding:'12px 16px',backgroundColor:C.bg,display:'flex',justifyContent:'space-between',alignItems:'center',borderBottom:'1.5px solid '+C.border}}>
      <b style={{color:C.accent,fontSize:'13px'}}>{'📁 '+sectionName}</b>
      <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap',justifyContent:'flex-end'}}>
        {onMarkSectionBasis && <button onClick={onMarkSectionBasis} style={{...btnG,padding:'4px 9px',fontSize:'11px'}} title='Автоматически подобрать основание расчёта для работ раздела'>
          <Bot size={11}/>Основания
        </button>}
        {total != null && <b style={{color:C.text,fontSize:'13px'}}>{internalTotal != null ? 'Дог. ' : ''}{formatRub(total)}</b>}
        {internalTotal != null && <b style={{color:C.textSec,fontSize:'13px'}}>{'Внутр. '+formatRub(internalTotal)}</b>}
      </div>
    </div>
  );
}
