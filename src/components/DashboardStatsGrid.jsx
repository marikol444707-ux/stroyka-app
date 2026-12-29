import {formatRub} from '../utils/formatMoney';
import {ruPlural} from '../utils/ruPlural';
import {expenseBasis} from '../utils/projectEconomyUtils';
import React from 'react';
import './DashboardStatsGrid.css';

export default function DashboardStatsGrid({
  dashboardProjects,
  accountingProjectLabel,
  budgetTotal,
  avgProg,
  progressLabel,
  totalDone,
  totalExpenses, showMoney=true, isMobile=false,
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
    {label:'Объекты',value:accountingProjectLabel ?? safeProjects.length,
      sub:accountingProjectLabel ? 'В работе' : ruPlural(safeProjects.length,'активный проект','активных проекта','активных проектов'),
      color:'#fdba74',bg:'rgba(234,88,12,.14)',border:'rgba(234,88,12,.32)',page:'projects'},
    {label:'Прогресс',value:avgProg == null ? '—' : avgProg+'%',sub:progressLabel,color:'#86efac',bg:'rgba(34,197,94,.12)',border:'rgba(34,197,94,.28)',page:'projects'},
    {label:'Расходы',value:formatRub(dashboardExpenses),sub:expenseBasis,color:'#bef264',bg:'rgba(132,204,22,.12)',border:'rgba(132,204,22,.28)',page:'accounting',tab:'payments'},
    {label:'Бюджет',value:(()=>{const stored=safeProjects.reduce((s,p)=>s+Number(p.budget||0),0);const t=Number.isFinite(Number(budgetTotal))?Number(budgetTotal):stored;return formatRub(t);})(),sub:'общий бюджет ₽',color:'#fca5a5',bg:'rgba(239,68,68,.12)',border:'rgba(239,68,68,.28)',page:'accounting',tab:'summary'},
  ];

  return (
    <section className={`dashboard-stats${isMobile ? ' dashboard-stats--compact' : ''}`} aria-label="Сводка по объектам">
      <div className="dashboard-stats__grid">
        {cards.filter(k=>showMoney || k.page!=='accounting').map(k=>{
          const money = k.page === 'accounting';
          const sub = isMobile && k.label === 'Расходы' ? null
            : isMobile && k.label === 'Бюджет' ? 'По активным объектам'
            : k.sub;
          return (
            <button type="button" className="dashboard-stats__card" key={k.label}
              style={{'--stat-color':k.color,'--stat-bg':k.bg,'--stat-border':k.border}}
              onClick={()=>{goToPage(k.page);if(k.tab)changeAccountingTab(k.tab);}}>
              <span className="dashboard-stats__label">{k.label}</span>
              <span className={`dashboard-stats__value${money ? ' dashboard-stats__value--money' : ''}`}>{money ? k.value.replace(/ ₽$/, '\u00a0₽') : k.value}</span>
              {sub && <span className="dashboard-stats__sub">{sub}</span>}
            </button>
          );
        })}
      </div>
      {isMobile && showMoney && <details className="dashboard-stats__expense-info">
        <summary>Что входит в расходы</summary>
        <p>{expenseBasis}</p>
      </details>}
    </section>
  );
}
