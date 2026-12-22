import {formatRub} from '../utils/formatMoney';
import {expenseBasis} from '../utils/projectEconomyUtils';
import React from 'react';

export default function DashboardStatsGrid({
  dashboardProjects,
  budgetTotal,
  avgProg,
  progressLabel,
  totalDone,
  totalExpenses, showMoney=true,
  setActivePage,
  navigateTo,
  setAccountingTab,
}) {
  const safeProjects = Array.isArray(dashboardProjects) ? dashboardProjects : [];
  const noop = () => {};
  const goToPage = typeof navigateTo === 'function'
    ? navigateTo
    : (typeof setActivePage === 'function' ? setActivePage : noop);
  const changeAccountingTab = typeof setAccountingTab === 'function' ? setAccountingTab : noop;
  const dashboardExpenses = Number.isFinite(Number(totalExpenses)) ? Number(totalExpenses) : Number(totalDone || 0);
  const cards = [
    {label:'Объекты',value:safeProjects.length,sub:'активных проектов',color:'#fdba74',bg:'rgba(234,88,12,.14)',border:'rgba(234,88,12,.32)',page:'projects'},
    {label:'Прогресс',value:avgProg == null ? '—' : avgProg+'%',sub:progressLabel,color:'#86efac',bg:'rgba(34,197,94,.12)',border:'rgba(34,197,94,.28)',page:'projects'},
    {label:'Расходы',value:formatRub(dashboardExpenses),sub:expenseBasis,color:'#bef264',bg:'rgba(132,204,22,.12)',border:'rgba(132,204,22,.28)',page:'accounting',tab:'payments'},
    {label:'Бюджет',value:(()=>{const stored=safeProjects.reduce((s,p)=>s+Number(p.budget||0),0);const t=Number.isFinite(Number(budgetTotal))?Number(budgetTotal):stored;return formatRub(t);})(),sub:'общий бюджет ₽',color:'#fca5a5',bg:'rgba(239,68,68,.12)',border:'rgba(239,68,68,.28)',page:'accounting',tab:'summary'},
  ];

  return (
    <div style={{display:'grid',gridAutoRows:'1fr',alignItems:'stretch',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,180px),1fr))',gap:'16px',marginBottom:'20px'}}>
      {cards.filter(k=>showMoney || k.page!=='accounting').map((k,i)=>(
        <div key={i} onClick={()=>{if(k.page){goToPage(k.page);if(k.tab)changeAccountingTab(k.tab);}}} style={{background:'rgba(17,24,39,.88)',border:'1px solid rgba(148,163,184,.18)',borderRadius:'22px',padding:'20px',backdropFilter:'blur(24px)',boxShadow:'0 24px 80px rgba(0,0,0,.35)',cursor:'pointer',transition:'transform 0.15s, box-shadow 0.15s'}} onMouseEnter={e=>{e.currentTarget.style.transform='translateY(-2px)';e.currentTarget.style.boxShadow='0 30px 90px rgba(0,0,0,.45)';}} onMouseLeave={e=>{e.currentTarget.style.transform='';e.currentTarget.style.boxShadow='0 24px 80px rgba(0,0,0,.35)';}}>
          <span style={{display:'inline-flex',borderRadius:'999px',padding:'5px 10px',fontSize:'11px',fontWeight:'700',background:k.bg,color:k.color,border:'1px solid '+k.border}}>{k.label}</span>
          <div style={{overflowWrap:'anywhere',fontSize:'clamp(22px,2.1vw,34px)',fontWeight:'800',letterSpacing:'-.04em',margin:'10px 0 4px',color:'#f8fafc'}}>{k.value}</div>
          <div style={{color:'#94a3b8',fontSize:'13px'}}>{k.sub}</div>
        </div>
      ))}
    </div>
  );
}
