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

// Presentation keys for the shared estimate register. Use stored object identity,
// not a display name, and only resolve against the already visible project list.
export function estimateRegisterProjectKey(project) {
  const id = positiveStoredId(project?.id ?? project?.projectId);
  return id ? 'project:' + (owner(project) || 0) + ':' + id : '';
}

export function estimateRegisterScope(projects, scope = estimateProjectScope(projects)) {
  const rows = scope.currentProjects.filter(p => estimateRegisterProjectKey(p));
  const keys = rows.map(estimateRegisterProjectKey);
  const unique = rows.filter(p => keys.filter(k => k === estimateRegisterProjectKey(p)).length === 1);
  const options = unique.map(p => {
    const name = String(p.name ?? p.projectName ?? 'Объект');
    const namesakes = rows.filter(row => projectName(row.name ?? row.projectName) === projectName(name));
    const sameId = namesakes.filter(row => positiveStoredId(row.id ?? row.projectId) === positiveStoredId(p.id ?? p.projectId));
    const label = namesakes.length > 1
      ? name + ' · объект №' + (p.id ?? p.projectId) + (sameId.length > 1 ? ' · компания №' + (owner(p) || '—') : '')
      : name;
    return { value: estimateRegisterProjectKey(p), label, project: p };
  }).sort((a,b) => a.label.localeCompare(b.label, 'ru'));

  function resolve(filter) {
    if (!filter) return null;
    const exact = options.find(option => option.value === filter);
    if (exact) return exact;
    // An old name-only filter may refer to a closed namesake as well.
    if (String(filter).startsWith('project:')) return null;
    const legacy = (Array.isArray(projects) ? projects : []).filter(p =>
      p && projectName(p.name ?? p.projectName) === projectName(filter));
    return legacy.length === 1 ? options.find(option => option.project === legacy[0]) || null : null;
  }

  function group(estimate) {
    const matched = options.filter(option => scope.belongsTo(estimate,option.project));
    if (matched.length === 1) return { key: matched[0].value, label: matched[0].label };
    const name = estimate?.projectName || estimate?.project || 'Без объекта';
    // Keep ambiguous/unassigned legacy estimates visible in the global register,
    // but do not merge their cards with a same-named confirmed project.
    return { key: 'unassigned:' + (positiveStoredId(estimate?.id) || name), label: name + ' · без однозначной привязки' };
  }

  return {options, resolve, group};
}

export function openProjectEstimateRegister(project, actions, keepSelection = false) {
  const key = estimateRegisterProjectKey(project);
  if (!key || projectIsClosed(project)) return false;
  if (!keepSelection && actions.hasUnsavedEstimateChanges) {
    // Preserve the editor and its pending changes. The user can finish saving
    // before choosing a different object.
    actions.setEstimatesTab?.('list');
    actions.navigateTo?.('estimates');
    return false;
  }
  actions.setEstimateProjectFilter?.(key);
  actions.setEstimatesTab?.('list');
  if (!keepSelection) {
    actions.setSelectedEstimate?.(null);
    actions.setEstimateSearch?.('');
  }
  actions.navigateTo?.('estimates');
  return true;
}
