import { isOpenAiStatus } from '../../utils/statusMetaUtils';
import { parseAiTaskPayload } from '../../utils/aiControlDescriptionUtils';

const normal = value => String(value || '').trim().toLowerCase().replace(/\s+/g,' ');
const company = row => row.companyId ?? row.company_id;
const important = row => ['Критично','Не хватает данных'].includes(row.severity);
const materialKey = row => [row.name || row.materialName, row.unit, row.workPackage || row.work_package || 'Основная'].map(normal);
const scope = row => [String(company(row) || ''), row.projectName || ''];
const caseKey = (task, payload) => JSON.stringify([...scope(task), ...materialKey(payload)]);

export function controlSummary(findings, tasks, companyId) {
  const active = row => row && isOpenAiStatus(row.status)
    && (!companyId || !company(row) || String(company(row)) === String(companyId));
  const open = (Array.isArray(findings) ? findings : []).filter(active);
  const links = new Set(open.map(row => JSON.stringify([...scope(row), String(row.id)])));
  const entries = (Array.isArray(tasks) ? tasks : []).filter(active)
    .map(task => ({task, payload: parseAiTaskPayload(task)}))
    .filter(({task,payload}) => task.findingId || /_review$/.test(payload.type || '')
      || ['material_norm_coverage','estimate_change_reconcile'].includes(payload.type));
  const separate = entries.filter(({task}) => !task.findingId || !links.has(JSON.stringify([...scope(task), String(task.findingId)])));
  const outside = new Map();
  for (const {task,payload} of separate) {
    if (payload.type === 'material_outside_estimate_review' && payload.materialName && payload.unit)
      outside.set(caseKey(task,payload),task);
  }
  const related = new Map();
  const cases = separate.filter(({task,payload}) => {
    if (payload.type !== 'warehouse_movement_estimate_review' || payload.issues?.length !== 1
        || payload.issues[0] !== 'no_estimate_material' || payload.estimateControl?.items?.length > 1) return true;
    const owner = outside.get(caseKey(task,payload));
    if (!owner) return true;
    related.set(owner,[...(related.get(owner) || []),task]);
    return false;
  });
  return {findings:open, tasks:entries.map(x=>x.task), standalone:cases.map(x=>x.task), related,
    count:open.length + cases.length,
    importantCount:open.filter(important).length + cases.filter(({task,payload}) => important(task) || important(payload)
      || (related.get(task) || []).some(row=>important(parseAiTaskPayload(row)))).length};
}

export function controlText(text) {
  return String(text || '').replace(/^(?:MATERIAL_RULE|WAREHOUSE_MOVEMENT_ESTIMATE|MATERIAL_CONTROL):.*$/gm,'')
    .replace(/[`]|\*\*/g,'').trim();
}

export function taskDescription(task, payload, rowsForPackage) {
  if (payload.type === 'material_outside_estimate_review') {
    const key = JSON.stringify(materialKey(payload));
    const matches = rowsForPackage(payload.workPackage || 'Основная').filter(row=>JSON.stringify(materialKey(row)) === key);
    const row = matches[0];
    if (matches.length === 1 && Number.isFinite(row.stock)) {
      return 'На объекте сейчас ' + row.stock + ' ' + row.unit + ' · ' + (row.workPackage || 'Основная')
        + (row.stock <= 0 || row.isOutsideEstimate === false ? '. Обновите контроль для повторной сверки.' : '. Проверьте соответствие смете.');
    }
    return 'На момент проверки · ' + controlText(task.description);
  }
  return controlText(task.description);
}

export function summaryMaterials(plan, stock) {
  const rows = new Map();
  for (const item of plan) {
    const key = JSON.stringify(materialKey(item));
    if (!rows.has(key)) rows.set(key,{...item,plan:0,stock:0});
    rows.get(key).plan += item.plan;
  }
  for (const item of stock) {
    const row = rows.get(JSON.stringify(materialKey(item)));
    if (row && item.unit && Number.isFinite(Number(item.quantity))) row.stock += Number(item.quantity);
  }
  return [...rows.values()].map(row=>({...row, difference:Math.max(0,row.plan-row.stock)}));
}
