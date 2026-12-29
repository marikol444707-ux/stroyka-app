import React from 'react';
import {CalendarDays, ChevronRight, ClipboardCheck, NotebookText, Truck} from 'lucide-react';
import {projectTabGroupsForRole} from '../../components/ProjectTabsNav';
import {assignedProjectsForUser, projectMatchesAssignment} from '../../utils/accessUtils';
import {businessDate, moscowTime, useCompanyZone} from '../../utils/moscowTime';
import {projectIsClosed} from '../estimates/estimateProjectScope';
import './siteDay.css';

export function siteScope(projects, journal, user, companyId) {
  const assignments = assignedProjectsForUser(user);
  const active = projects.filter(p => !projectIsClosed(p) && Number(p.id) > 0
    && Number(p.companyId ?? p.company_id) === companyId
    && (!assignments.length || projectMatchesAssignment(p, assignments)));
  const ids = new Set(active.map(p => Number(p.id)));
  // Only link journal entries with a stable object ID. Names can repeat.
  const works = journal.filter(w => ids.has(Number(w.projectId ?? w.project_id))
    && Number(w.companyId ?? w.company_id ?? companyId) === companyId);
  return {active, works};
}

const supplyLinks = [['Заявки', 'all'], ['Поставки', 'deliveries']];
const foremanLinks = [['На подтверждение', 'inbox'], ['Поставщики', 'suppliers']];
const normalize = value => value.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

export default function SiteDay({role, projects, readings, links, works, limit, onProject, onTab, onSupply, children}) {
  const [query, setQuery] = React.useState('');
  const [pages, setPages] = React.useState(1);
  const input = React.useRef(null);
  const nextProject = React.useRef(null);
  const search = value => {
    setQuery(value);
    setPages(1);
    nextProject.current = null;
  };
  const zone = useCompanyZone();
  const today = businessDate(new Date(), zone);
  const chief = role === 'главный_инженер';
  const planning = projectTabGroupsForRole(role).find(group => group.id === 'object');
  const tab = planning?.tabs.find(name => ['График', 'Карта руководителя'].includes(name));
  const schedule = tab ? [{tab, label:tab, group:planning.id}] : [];
  const orderedLinks = chief ? [...schedule, ...links] : [...links, ...schedule];
  const pending = new Map();
  works.forEach(w => {
    if (w.status && !['На проверке', 'Автоматически из сметы'].includes(w.status)) return;
    const id = Number(w.projectId ?? w.project_id);
    pending.set(id, (pending.get(id) || 0) + 1);
  });
  const rows = projects.map((project, index) => ({
    project, reading:readings[index], date:businessDate(project.deadline || '', zone),
    count: pending.get(Number(project.id)) || 0,
  }));
  rows.sort((a, b) => (!chief && b.count - a.count)
    || (a.date || '9999').localeCompare(b.date || '9999'));
  const term = normalize(query);
  const number = term.replace(/^№\s*/, '');
  const matches = term ? rows.filter(({project}) =>
    String(project.id) === number || normalize(project.name || '').includes(term)) : rows;
  const shown = pages * limit;
  return (
    <div className="day-grid site-day">
      <section className="day-focus" aria-label="Работа на площадке">
        <h2>{chief ? 'Готовность к работам' : 'Сегодня на площадке'}</h2>
        {!rows.length && <p>Нет активных объектов</p>}
        {(rows.length > 1 || query) && (
          <div className="site-search">
            <input type="search" ref={input} value={query} onChange={event => search(event.target.value)}
              aria-label="Поиск объекта на площадке" placeholder="Название или № объекта"/>
            {query && <button type="button" onClick={() => { search(''); input.current.focus(); }}>Очистить поиск</button>}
            <span role="status">
              {term && rows.length > 0 && (matches.length
                ? 'Найдено ' + matches.length + ' из ' + rows.length
                : 'Объект не найден. Измените запрос.')}
            </span>
          </div>
        )}
        {matches.slice(0, shown).map(({project, reading, date, count}) => (
          <div key={project.id} className="day-project">
            <button type="button" onClick={() => onProject(project.id)} ref={node => {
              if (node && nextProject.current === project.id) {
                nextProject.current = null;
                node.focus();
              }
            }}>
              <span><strong>{project.name}</strong><small>{project.client} · № {project.id}</small></span>
              <span className="day-progress">
                {reading.percent !== null && <progress aria-label={'Готовность объекта ' + project.name} value={reading.percent} max={100}/>}
                <b>{reading.percent === null ? '—' : reading.percent + '%'}</b>
              </span>
              <ChevronRight aria-hidden="true" size={17}/>
            </button>
            <div className="day-caption">
              <span>{reading.label}</span>
              <span data-late={Boolean(date && date < today)}>{date
                ? (date < today ? 'Срок истёк' : 'Срок') + ' · ' + moscowTime(project.deadline, false, zone)
                : 'Срок не указан'}</span>
            </div>
            <div className="site-actions" role="group" aria-label={'Работа на объекте: ' + project.name}>
              {orderedLinks.map(link => {
                const Icon = link.group === 'work' ? NotebookText : link.group === 'materials' ? ClipboardCheck : CalendarDays;
                return <button key={link.tab} type="button" onClick={event => onTab(event, project.id, link)}>
                  <Icon size={17} aria-hidden="true"/>{link.label}
                </button>;
              })}
            </div>
            {count > 0 && <p>Работы к приёмке · {count}</p>}
          </div>
        ))}
        {matches.length > shown && <button type="button" className="site-all" onClick={() => {
          nextProject.current = matches[shown].project.id;
          setPages(pages + 1);
        }}>Показать ещё · {Math.min(limit, matches.length - shown)}</button>}
        <button type="button" className="site-all" onClick={() => onProject()}>Все объекты ({rows.length}) <ChevronRight size={18} aria-hidden="true"/></button>
      </section>
      <section className="day-focus" aria-label="Контроль работ">
        <h2>Поручения и контроль</h2>
        {children}
        {onSupply && <nav className="site-actions" aria-label="Снабжение по объектам">
          {(chief ? supplyLinks : [...supplyLinks, ...foremanLinks]).map(([label, key]) =>
            <button key={key} type="button" onClick={() => onSupply(key)}><Truck size={17} aria-hidden="true"/>{label}</button>)}
        </nav>}
      </section>
    </div>
  );
}
