import React, {useEffect, useRef, useState} from 'react';
import {CalendarDays, Search, X} from 'lucide-react';
import {projectProgressReading, financeRowMatchesProject} from '../../utils/projectEconomyUtils';
import {businessDate, moscowTime, useCompanyZone} from '../../utils/moscowTime';
import {formatRub} from '../../utils/formatMoney';
import {projectIsClosed} from '../estimates/estimateProjectScope';
import './directorProjectList.css';

const normalize = value => String(value ?? '').toLowerCase().replace(/ё/g,'е').trim().replace(/\s+/g,' ');
const empty = {query:'', status:''};

export function useProjectList(rows, scope, expandedId, stages) {
  const stagesById = React.useMemo(() => {
    const index = new Map();
    if (!scope) return index;
    for (const stage of stages || []) {
      // Names alone can refer to more than one object.
      const id = Number(stage?.projectId ?? stage?.project_id);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(stage);
    }
    return index;
  }, [scope, stages]);
  const [filters, setFilters] = useState(empty);
  const previousId = useRef(expandedId);
  const query = normalize(filters.query);
  const matches = project => (!filters.status || filters.status === project.status)
    && (!query || [project.name, project.client, project.address].some(value => normalize(value).includes(query)));
  const results = scope ? rows.filter(matches) : rows;
  const visible = results.some(project => project.id === expandedId);
  useEffect(() => setFilters(empty), [scope]);
  // A navigation link may expand an object outside the current search.
  useEffect(() => {
    if (expandedId != null && previousId.current !== expandedId && !visible) setFilters(empty);
    previousId.current = expandedId;
  }, [expandedId, visible]);

  const retained = scope && !visible && expandedId != null && rows.find(project => project.id === expandedId);
  return {
    // Preserve the expanded tab and unsaved edits while typing.
    rows: retained ? rows.filter(p => p === retained || matches(p)) : results,
    retained, stagesById,
    controls: {filters, setFilters, count:results.length, total:rows.length,
      statuses:scope ? [...new Set(rows.map(project => project.status).filter(Boolean))] : []},
  };
}

export function ProjectListTools({filters, setFilters, count, total, statuses, archive, children}) {
  const active = filters.query || filters.status;
  return (
    <header className="object-tools">
      <div className="object-title">
        <h1><span className="object-symbol" aria-hidden="true"/>{archive ? 'Архив объектов' : 'Объекты'}</h1>
        <div className="object-actions">{children}</div>
      </div>
      <div className="object-filters" role="search" aria-label="Поиск объектов">
        <label><Search size={18} aria-hidden="true"/>
          <input type="search" aria-label="Найти объект" placeholder="Объект, адрес, заказчик"
            value={filters.query} onChange={e=>setFilters({...filters,query:e.target.value})}/>
        </label>
        <select aria-label="Статус объекта" value={filters.status}
          onChange={e=>setFilters({...filters,status:e.target.value})}>
          <option value="">Все статусы</option>
          {filters.status && !statuses.includes(filters.status) && <option>{filters.status}</option>}
          {statuses.map(status=><option key={status}>{status}</option>)}
        </select>
        {active && <button type="button" onClick={()=>setFilters(empty)}><X size={16}/>Сбросить</button>}
      </div>
      <p aria-live="polite" aria-atomic="true">{count ? 'Показано ' + count + ' из ' + total : active
        ? 'Ничего не найдено. Измените запрос или сбросьте фильтры.'
        : archive ? 'Архив пуст' : 'Нет активных объектов'}</p>
    </header>
  );
}

function nearestStage(project, stages) {
  return (stages || []).reduce((best, stage) => {
    if (!financeRowMatchesProject(stage, project)
        || !stage.name || !['В работе','Просрочен','Не начат'].includes(stage.status)) return best;
    if (!best || (stage.endDate && (!best.endDate || stage.endDate < best.endDate))) return stage;
    return best;
  }, null);
}

export function ProjectListSummary({project, stages, projectPlanDone, canSeeFinance, total}) {
  const zone = useCompanyZone();
  const closed = projectIsClosed(project);
  const stage = !closed && nearestStage(project, stages);
  const {percent, label} = projectProgressReading(project, projectPlanDone);
  const details = [project.client, project.address, project.floors > 1 && project.floors + ' эт.',
    project.liters && 'Лит. ' + project.liters].filter(Boolean);
  const today = businessDate(new Date(), zone);
  const deadline = project.deadline && businessDate(project.deadline, zone);
  const late = !closed && deadline && deadline < today;
  return (
    <span className="object-summary">
      <span className="object-identity">
        <span className="object-heading"><b>{project.name}</b>
          {project.status && <span className="object-status">{project.status}</span>}
        </span>
        {details.length > 0 && <span>{details.join(' · ')}</span>}
        {project.openWarrantyCount > 0 && <strong className="object-warning">Гарантия · открыто {project.openWarrantyCount}</strong>}
      </span>
      <span className="object-progress">
        <span>Готовность <b>{percent == null ? '—' : percent + '%'}</b></span>
        {percent != null && <progress aria-label={'Готовность объекта ' + project.name} max={100} value={percent}/>}
        <small>{label}</small>
      </span>
      <span className="object-dates">
        <strong className={late ? 'object-warning' : undefined}><CalendarDays size={16} aria-hidden="true"/>
          {late ? 'Срок истёк' : 'Срок'} · {moscowTime(project.deadline, false, zone)}</strong>
        {stage && <span>{stage.name}{stage.endDate && ' · до ' + moscowTime(stage.endDate,false,zone)}</span>}
      </span>
      {canSeeFinance && <span className="object-finance">
        <span>Расходы <b>{formatRub(total)}</b></span>
        <span>Бюджет <b>{formatRub(project.budget ?? 0)}</b></span>
      </span>}
    </span>
  );
}
