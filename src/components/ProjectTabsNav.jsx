import React from 'react';
import {Boxes, ChevronDown, Files, Hammer, LayoutDashboard, Wallet} from 'lucide-react';
import './directorProjectNav.css';

const directorIcons = {object:LayoutDashboard, work:Hammer, materials:Boxes, docs:Files, finance:Wallet};
const tabTitle = tab => tab === 'Финансы' ? 'Сводка' : tab;

function GroupIcon({id}) {
  const Icon = directorIcons[id];
  return <Icon size={21} aria-hidden="true"/>;
}

function ProjectTabPicker({groups, currentTab, activeGroup, onSelect}) {
  const directOnly = activeGroup && !activeGroup.tabs.includes(currentTab);
  return (
    <label className="project-tab-picker">
      <span>Вкладка</span>
      <select value={activeGroup ? currentTab : ''} aria-label="Перейти к вкладке объекта"
        onChange={event => {
          const tab = event.target.value;
          const group = groups.find(item => item.tabs.includes(tab));
          if (group && tab !== currentTab) onSelect(group.id, tab);
        }}>
        {!activeGroup && <option value="" disabled>Выберите вкладку</option>}
        {directOnly && <option value={currentTab} disabled>{tabTitle(currentTab)}</option>}
        {groups.map(group => (
          <optgroup key={group.id} label={group.label}>
            {group.tabs.map(tab => <option key={tab} value={tab}>{tabTitle(tab)}</option>)}
          </optgroup>
        ))}
      </select>
      <ChevronDown aria-hidden="true" size={18}/>
    </label>
  );
}


const canSeeJournalReconcileRole = (role) => ['директор','зам_директора','бухгалтер','прораб','главный_инженер','сметчик'].includes(role);
const DIRECTOR_MAP_ENABLED = process.env.REACT_APP_FEATURE_DIRECTOR_MAP !== 'false';
const OBJECT_PLANNING_TABS = DIRECTOR_MAP_ENABLED ? ['Карта руководителя'] : ['График','Этапы'];
const OBJECT_INTERNAL_TABS = DIRECTOR_MAP_ENABLED ? ['График','Этапы'] : [];

export const resolveProjectTab = tab => {
  if (tab === 'Главный') return 'Производство работ';
  if (tab === 'Паспорт') return 'Общее';
  return tab;
};

const groupContainsTab = (group, tab) => [
  ...(group.tabs || []),
  ...(group.hiddenTabs || []),
].includes(tab);

const projectTabGroupsForRole = (role) => {
  const foreman = role === 'прораб';
  const chiefEngineer = role === 'главный_инженер';
  const siteRole = foreman || chiefEngineer;
  const groups = [
    { id: 'object', icon: '🏗️', label: 'Обзор',
      tabs: ['Общее', 'Запуск объекта', ...OBJECT_PLANNING_TABS, 'ИИ-контроль', 'Чат'],
      hiddenTabs: OBJECT_INTERNAL_TABS },
    { id: 'work', icon: '🔨', label: 'Работы',
      tabs: ['Производство работ', 'Смета', 'Проект / Обмеры', 'Помещения',
        ...(chiefEngineer || role === 'зам_директора' ? [] : ['Расчёт с бригадой']),
        'Изменения к смете', 'Сверки смет',
        ...(canSeeJournalReconcileRole(role) ? ['Сверка ЖПР'] : []),
        'Чек-листы', ...(siteRole ? ['Погода'] : [])],
      hiddenTabs: siteRole ? [] : ['Погода'] },
    { id: 'materials', icon: '📦', label: 'Материалы',
      tabs: ['Материалы', 'Входной контроль', 'Кабельная продукция'] },
    { id: 'docs', icon: '📋', label: 'Документы',
      tabs: ['📁 Реестр', '✉️ Переписка', 'АОСР', 'Журнал ТБ', 'Предписания',
        ...(['директор', 'бухгалтер', 'сметчик'].includes(role) ? ['КС-2', 'КС-3'] : []),
        'Акты технадзора', 'Замечания ГСН', 'Гарантия'] },
  ];
  // Keep the existing set of finance tabs for each role; grouping is not authorization.
  if (!siteRole) groups.push({ id: 'finance', icon: '💰', label: 'Деньги', tabs: ['Финансы'] });
  return groups;
};

function ProjectTabsNav({
  C,
  role,
  activeProjectTab,
  setActiveProjectTab,
  setActiveTabGroup,
}) {
  const director = role === 'директор';
  const tabGroups = projectTabGroupsForRole(role);
  const openTab = (group, tab) => {
    setActiveTabGroup(group);
    setActiveProjectTab(tab);
  };
  const currentTab = resolveProjectTab(activeProjectTab);
  // The actual tab is the source of truth, including legacy deep links.
  const activeGroup = tabGroups.find(group=>groupContainsTab(group, currentTab));
  const visibleTabs = activeGroup && (activeGroup.tabs.includes(currentTab)
    ? activeGroup.tabs
    : [...activeGroup.tabs, currentTab]);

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
  }, [currentTab, activeGroup?.id]);

  return (
    <div className="project-nav" data-director={director || undefined}>
      <div className="project-nav-groups" role="group" aria-label="Разделы объекта" style={{'--group-count':tabGroups.length}}>
        {tabGroups.map(group=>(
          <button type="button" key={group.id} aria-pressed={activeGroup?.id === group.id}
            onClick={()=>{if (activeGroup?.id !== group.id && group.tabs.length) openTab(group.id, group.tabs[0]);}}
            style={director ? undefined : {padding:'12px 4px',borderRadius:'12px',cursor:'pointer',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'4px',backgroundColor:activeGroup&&activeGroup.id===group.id?C.accentLight:C.bgWhite,border:'1.5px solid '+(activeGroup&&activeGroup.id===group.id?C.accentBorder:C.border),transition:'all 0.15s',minHeight:'72px'}}
          >
            {director ? <GroupIcon id={group.id}/> : <span aria-hidden='true' style={{fontSize:'22px',lineHeight:1,display:'flex',alignItems:'center',justifyContent:'center'}}>{group.icon}</span>}
            <span style={director ? undefined : {fontSize:'12px',fontWeight:activeGroup&&activeGroup.id===group.id?'700':'500',color:activeGroup&&activeGroup.id===group.id?C.accent:C.textSec,textAlign:'center',lineHeight:1.2}}>{group.label}</span>
          </button>
        ))}
      </div>
      {director && <ProjectTabPicker groups={tabGroups} currentTab={currentTab}
        activeGroup={activeGroup} onSelect={openTab}/>}
      {activeGroup&&(
        <div key={activeGroup.id} className="project-nav-tabs" role="group" aria-label={'Вкладки: '+activeGroup.label} style={director ? undefined : {display:'flex',gap:'4px',overflowX:'auto',minHeight:'34px',alignItems:'center',paddingBottom:'2px',paddingRight:'20px',WebkitOverflowScrolling:'touch'}}>
          {visibleTabs.map(tab=>(
            <button type="button" ref={currentTab===tab ? selectedTab : null} aria-pressed={currentTab===tab} key={tab} onClick={()=>setActiveProjectTab(tab)} style={director ? {minHeight:44} : {padding:'6px 12px',minHeight:44,backgroundColor:currentTab===tab?C.accent:C.bgWhite,cursor:'pointer',fontSize:'12px',fontWeight:currentTab===tab?'700':'400',color:currentTab===tab?'white':C.textSec,borderRadius:'20px',border:'1.5px solid '+(currentTab===tab?C.accent:C.border),flexShrink:0,whiteSpace:'nowrap'}}>
              {tabTitle(tab)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export { projectTabGroupsForRole };
export default ProjectTabsNav;
