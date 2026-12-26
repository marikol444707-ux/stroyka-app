import React from 'react';
import {AlertTriangle, ChevronRight, CircleCheck} from 'lucide-react';

export default function DashboardRisksPanel({
  emerald = false,
  risks,
  isMobile=false,
  setShowReimburseModal,
  setActivePage,
  setWarehouseTab,
  openProject,
}) {
  const safeRisks = Array.isArray(risks) ? risks : [];
  const openReimburse = typeof setShowReimburseModal === 'function' ? setShowReimburseModal : () => {};
  const goToPage = typeof setActivePage === 'function' ? setActivePage : () => {};
  const changeWarehouseTab = typeof setWarehouseTab === 'function' ? setWarehouseTab : () => {};

  const openRisk = (r) => {
    if (r.action==='reimburse') { openReimburse(true); return; }
    if (r.projectId && typeof openProject === 'function') openProject({projectId: r.projectId, tab: r.projectTab, tabGroup: r.tabGroup});
    if (r.page) { goToPage(r.page); if (r.tab) changeWarehouseTab(r.tab); }
  };

  if (emerald) {
    return (
      <div className="day-risks">
        {safeRisks.length === 0 && <p><CircleCheck size={18}/> Нет текущих предупреждений</p>}
        {safeRisks.map((risk, index) => (
          <button type="button" key={index} onClick={() => openRisk(risk)}
            disabled={!risk.page && !risk.action} data-severity={risk.severity}>
            <AlertTriangle size={18} aria-hidden="true"/><span>{risk.text}</span>
            {(risk.page || risk.action) && <ChevronRight size={16} aria-hidden="true"/>}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div style={{background:'rgba(17,24,39,.88)',border:'1px solid rgba(148,163,184,.18)',borderRadius:isMobile?'14px':'22px',padding:isMobile?'12px':'20px',backdropFilter:isMobile?'none':'blur(24px)'}}>
      <h2 style={{margin:isMobile?'0 0 8px':'0 0 12px',fontSize:isMobile?'15px':'17px',color:'#f8fafc',display:'flex',alignItems:'center',gap:'8px'}}>⚠️ Предупреждения системы {safeRisks.length>0&&<span style={{fontSize:'12px',padding:'2px 8px',borderRadius:'10px',background:'rgba(239,68,68,.2)',color:'#fca5a5',fontWeight:'700'}}>{safeRisks.length}</span>}</h2>
      {safeRisks.length>0?safeRisks.map((r,i)=>{
        const cdng=r.severity==='danger';
        const isClickable = r.page || r.action;
        return(<div key={i} onClick={isClickable?()=>openRisk(r):undefined} style={{padding:isMobile?'8px':'10px 12px',borderRadius:isMobile?'8px':'12px',background:cdng?'rgba(239,68,68,.10)':'rgba(245,158,11,.10)',border:'1px solid '+(cdng?'rgba(239,68,68,.22)':'rgba(245,158,11,.24)'),color:cdng?'#fca5a5':'#fcd34d',fontSize:'12px',marginBottom:'8px',display:'flex',gap:'8px',alignItems:'flex-start',cursor:isClickable?'pointer':'default',transition:'transform 0.15s'}} onMouseEnter={e=>{if(isClickable) e.currentTarget.style.transform='translateX(2px)';}} onMouseLeave={e=>{e.currentTarget.style.transform='';}}>
          <span style={{fontSize:'14px',flexShrink:0}}>{r.icon}</span>
          <span style={{flex:1}}>{r.text}</span>
          {isClickable && <span style={{fontSize:'11px',opacity:0.6}}>→</span>}
        </div>);
      }):<div style={{padding:'14px',borderRadius:'14px',background:'rgba(34,197,94,.10)',border:'1px solid rgba(34,197,94,.24)',color:'#86efac',fontSize:'13px',textAlign:'center'}}>✅ Всё под контролем<br/><span style={{fontSize:'11px',color:'#94a3b8'}}>Нет просроченных проектов, дефицита материалов, открытых замечаний и изменений к смете свыше 10%</span></div>}
    </div>
  );
}
