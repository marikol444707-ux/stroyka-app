import {positiveStoredId} from './projectEstimateOwnership';

const closedStatuses = new Set(['завершен','закрыт','закрытый','архив']);
const owner = row => positiveStoredId(row?.companyId ?? row?.company_id);
const projectName = row => String(row ?? '').trim().replace(/\s+/g,' ').toLowerCase();

export function projectIsClosed(project) {
  const flag = project?.archived;
  return flag === true || flag === 1 || flag === '1' || String(flag).toLowerCase() === 'true'
    || closedStatuses.has(String(project?.status || '').trim().toLowerCase().replace(/ё/g,'е'));
}

// This is a display filter applied AFTER the user's permissions. Never change
// the status of an estimate or discard its lines from the shared project data.
export function estimateProjectScope(projects) {
  const byId = new Map(), byName = new Map();
  const add = (index, key, project) => {
    if (!key) return;
    if (!index.has(key)) index.set(key,[]);
    index.get(key).push(project);
  };
  const rows = Array.isArray(projects) ? projects.filter(Boolean) : [];
  rows.forEach(p => {
    add(byId, positiveStoredId(p.id ?? p.projectId), p);
    add(byName, projectName(p.name ?? p.projectName), p);
  });

  function candidates(estimate) {
    const raw = estimate?.projectId ?? estimate?.project_id;
    const identified = raw != null && raw !== '' && raw !== 0 && raw !== '0';
    const name = projectName(estimate?.projectName ?? estimate?.project_name ?? estimate?.project);
    const matches = identified ? byId.get(positiveStoredId(raw)) : byName.get(name);
    const company = owner(estimate);
    return (matches || []).filter(p => !company || !owner(p) || company === owner(p));
  }

  function belongsTo(estimate, project) {
    const matches = candidates(estimate);
    // Name-only legacy entries must not enter two different project archives.
    return matches.length === 1 && matches[0] === project;
  }

  function isClosed(estimate) {
    return candidates(estimate).some(projectIsClosed);
  }

  return {isClosed, belongsTo, currentProjects: rows.filter(p => !projectIsClosed(p))};
}
