import React from 'react';

const canSeeJournalReconcileRole = (role) => ['директор','зам_директора','бухгалтер','прораб','главный_инженер','сметчик'].includes(role);
const DIRECTOR_MAP_ENABLED = process.env.REACT_APP_FEATURE_DIRECTOR_MAP !== 'false';
const OBJECT_PLANNING_TABS = DIRECTOR_MAP_ENABLED ? ['Карта руководителя'] : ['График','Этапы'];
const OBJECT_INTERNAL_TABS = DIRECTOR_MAP_ENABLED ? ['График','Этапы'] : [];

const groupContainsTab = (group, tab) => [
  ...(group.tabs || []),
  ...(group.hiddenTabs || []),
].includes(tab);

const projectTabGroupsForRole = (role) => {
  const canSeeJournalReconcile = canSeeJournalReconcileRole(role);
  if (role === 'прораб') {
    return [
      {id:'work',icon:'🔨',label:'Работы',tabs:['Расчёт с бригадой','Изменения к смете','Сверки смет',...(canSeeJournalReconcile?['Сверка ЖПР']:[]),'Чек-листы','Смета','Производство работ','Погода']},
      {id:'object',icon:'🏗️',label:'Объект',tabs:['Общее','Запуск объекта','ИИ-контроль','Проект / Обмеры','Помещения',...OBJECT_PLANNING_TABS,'Материалы'],hiddenTabs:OBJECT_INTERNAL_TABS},
      {id:'journals',icon:'📚',label:'Журналы',tabs:['Главный','АОСР','Входной контроль','Кабельная продукция','Журнал ТБ','Предписания','Чат']},
      {id:'docs',icon:'📋',label:'Документы',tabs:['📁 Реестр','✉️ Переписка','Акты технадзора','Замечания ГСН','Гарантия']},
    ];
  }
  return [
    {id:'work',icon:'🔨',label:'Работы',tabs:[...(['главный_инженер','зам_директора'].includes(role)?[]:['Расчёт с бригадой']),'Изменения к смете','Сверки смет',...(canSeeJournalReconcile?['Сверка ЖПР']:[]),'Чек-листы',...(role==='главный_инженер'?['Производство работ','Погода']:[])]},
    role==='главный_инженер' ? {id:'estimate',icon:'📋',label:'Смета',tabs:['Смета']} : {id:'finance',icon:'💰',label:'Финансы',tabs:['Финансы','Смета']},
    {id:'object',icon:'🏗️',label:'Объект',tabs:['Общее','Запуск объекта','ИИ-контроль','Проект / Обмеры','Помещения',...OBJECT_PLANNING_TABS,'Материалы'],hiddenTabs:OBJECT_INTERNAL_TABS},
    {id:'journals',icon:'📚',label:'Журналы',tabs:['Главный',...(role==='главный_инженер'?[]:['Производство работ']),'АОСР','Входной контроль','Кабельная продукция','Журнал ТБ','Предписания','Чат'],hiddenTabs:role==='главный_инженер'?[]:['Погода']},
    {id:'docs',icon:'📋',label:'Документы',tabs:['📁 Реестр','✉️ Переписка',...(['директор','бухгалтер','сметчик'].includes(role)?['КС-2','КС-3']:[]),'Паспорт','Акты технадзора','Замечания ГСН','Гарантия']},
  ];
};

function ProjectTabsNav({
  C,
  role,
  activeProjectTab,
  activeTabGroup,
  setActiveProjectTab,
  setActiveTabGroup,
}) {
  const tabGroups = projectTabGroupsForRole(role);
  const activeGroup = tabGroups.find(group=>groupContainsTab(group, activeProjectTab));

  const selectedTab = React.useRef(null);
  React.useLayoutEffect(() => {
    const button = selectedTab.current;
    if (!button) return undefined;
    const row = button.parentElement;
    const reveal = () => {
      const bounds = row.getBoundingClientRect();
      const tab = button.getBoundingClientRect();
      if (tab.left < bounds.left || tab.right > bounds.right) {
        // Scroll this row only, leaving the document and project card in place.
        row.scrollLeft += (tab.left + tab.right - bounds.left - bounds.right) / 2;
      }
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, [activeProjectTab, activeGroup?.id]);

  return (
    <div className="project-nav">
      <div className="project-nav-groups" style={{'--group-count':tabGroups.length}}>
        {tabGroups.map(group=>(
          <button type="button" key={group.id} aria-pressed={activeGroup?.id === group.id}
            onClick={()=>{if(activeGroup?.id===group.id)return;setActiveTabGroup(group.id);if(group.tabs.length>0)setActiveProjectTab(group.tabs[0]);}}
            style={{padding:'12px 4px',borderRadius:'12px',cursor:'pointer',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'4px',backgroundColor:activeGroup&&activeGroup.id===group.id?C.accentLight:C.bgWhite,border:'1.5px solid '+(activeGroup&&activeGroup.id===group.id?C.accentBorder:C.border),transition:'all 0.15s',minHeight:'72px'}}
          >
            <span aria-hidden='true' style={{fontSize:'22px',lineHeight:1,display:'flex',alignItems:'center',justifyContent:'center'}}>{group.icon}</span>
            <span style={{fontSize:'12px',fontWeight:activeGroup&&activeGroup.id===group.id?'700':'500',color:activeGroup&&activeGroup.id===group.id?C.accent:C.textSec,textAlign:'center',lineHeight:1.2}}>{group.label}</span>
          </button>
        ))}
      </div>
      {activeGroup&&(
        <div key={activeGroup.id} className="project-nav-tabs" style={{display:'flex',gap:'4px',overflowX:'auto',minHeight:'34px',alignItems:'center',paddingBottom:'2px'}}>
          {activeGroup.tabs.map(tab=>(
            <button type="button" ref={activeProjectTab===tab ? selectedTab : null} aria-pressed={activeProjectTab===tab} key={tab} onClick={()=>setActiveProjectTab(tab)} style={{padding:'6px 12px',backgroundColor:activeProjectTab===tab?C.accent:C.bgWhite,cursor:'pointer',fontSize:'12px',fontWeight:activeProjectTab===tab?'700':'400',color:activeProjectTab===tab?'white':C.textSec,borderRadius:'20px',border:'1.5px solid '+(activeProjectTab===tab?C.accent:C.border),flexShrink:0,whiteSpace:'nowrap'}}>
              {tab==='Финансы'?'Сводка':tab}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export { projectTabGroupsForRole };
export default ProjectTabsNav;
