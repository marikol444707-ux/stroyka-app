import React, {useEffect, useRef, useState} from 'react';
import {CalendarDays, CircleAlert, Search, UserRound, X} from 'lucide-react';
import {projectProgressReading} from '../../utils/projectEconomyUtils';
import {businessDate, moscowTime, useCompanyZone} from '../../utils/moscowTime';
import {formatRub} from '../../utils/formatMoney';
import {positiveStoredId} from '../estimates/projectEstimateOwnership';
import {projectIsClosed} from '../estimates/estimateProjectScope';
import './directorProjectList.css';

const normalize = value => String(value ?? '').toLowerCase().replace(/ё/g,'е').trim().replace(/\s+/g,' ');
const empty = {query:'', status:''};

export function useProjectList(rows, scope, expandedId, stages, revealIntent = null) {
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
  const previousIntent = useRef(null);
  const query = normalize(filters.query);
  const matches = project => (!filters.status || filters.status === project.status)
    && (!query || [project.name, project.client, project.address].some(value => normalize(value).includes(query)));
  const results = scope ? rows.filter(matches) : rows;
  const visible = results.some(project => project.id === expandedId);
  useEffect(() => setFilters(empty), [scope]);
  // Reveal before the destination takes focus. A search selection can remain in
  // context, so only a new navigation should override a later manual filter.
  React.useLayoutEffect(() => {
    const newSelection = revealIntent && previousIntent.current !== revealIntent;
    previousIntent.current = revealIntent;
    if (expandedId != null && !visible && (newSelection || previousId.current !== expandedId)) setFilters(empty);
    previousId.current = expandedId;
  }, [expandedId, visible, revealIntent]);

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

function stageDate(value, zone) {
  const day = businessDate(value, zone);
  if (!day) return '';
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === day ? day : '';
}

function nearestStage(project, stages, zone) {
  const owner = positiveStoredId(project.companyId ?? project.company_id);
  const id = positiveStoredId(project.id);
  if (!id || !owner) return null;
  let next = null;
  for (const stage of stages || []) {
    if (positiveStoredId(stage?.projectId ?? stage?.project_id) !== id ||
        positiveStoredId(stage.companyId ?? stage.company_id) !== owner ||
        !stage.name?.trim() || !['В работе','Просрочен','Не начат','Заморожен'].includes(stage.status)) continue;
    const day = stageDate(stage.endDate, zone);
    if (!next || (day && (!next.day || day < next.day))) next = {stage, day};
  }
  return next;
}

function StageBrief({next, today, deadline}) {
  const {stage, day} = next;
  const owner = stage.responsible?.trim();
  const issue = stage.status === 'Заморожен' ? 'Этап заморожен'
    : stage.status === 'Просрочен' || (day && day < today) ? 'Этап просрочен'
    : !day ? 'Нет даты окончания этапа'
    : deadline && day > deadline ? 'Этап выходит за срок объекта'
    : day === today ? 'Срок этапа сегодня' : '';
  return <span className="object-stage">
    <span className="object-stage-title">{stage.name}{day && ' · до ' + moscowTime(day)}</span>
    <span className={'object-stage-owner' + (owner ? '' : ' object-warning')}>
      <UserRound size={15} aria-hidden="true"/>
      <span>{owner ? 'Отвечает за этап · ' + owner : 'Ответственный не назначен'}</span>
    </span>
    {issue && <strong className="object-warning"><CircleAlert size={15} aria-hidden="true"/>{issue}</strong>}
  </span>;
}

export function ProjectListSummary({project, stages, projectPlanDone, canSeeFinance, total, cardBudget = project.budget}) {
  const zone = useCompanyZone();
  const closed = projectIsClosed(project);
  const amount = Number(cardBudget) > 0 ? Number(cardBudget) : Number(project.budget);
  const estimateOnly = !(Number(cardBudget) > 0) && amount > 0;
  const stage = !closed && nearestStage(project, stages, zone);
  const {percent, label} = projectProgressReading(project, projectPlanDone);
  const details = [project.client, project.address, project.floors > 1 && project.floors + ' эт.',
    project.liters && 'Лит. ' + project.liters].filter(Boolean);
  const today = businessDate(new Date(), zone);
  const deadline = stageDate(project.deadline, zone);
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
        {stage && <StageBrief next={stage} today={today} deadline={deadline}/>}
      </span>
      {canSeeFinance && <span className="object-finance">
        <span>Расходы <b>{formatRub(total)}</b></span>
        <span>{estimateOnly ? 'По смете' : 'Бюджет'}{' '}
          <b>{amount > 0 ? formatRub(amount) : 'не задан'}</b>
        </span>
      </span>}
    </span>
  );
}
