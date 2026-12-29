import { estimateKind, estimatePackage, estimateHasLoadedSections } from './estimateUtils';
import { immutableStoredProjectOwner, positiveStoredId, sameStoredProjectOwner } from '../features/estimates/projectEstimateOwnership';

const kinds = ['Заказчик', 'Материалы'];

// The runtime intentionally omits ambiguous active groups. A printable
// report needs evidence of the full active set, not just its safe subset.
export function materialPlanProof(project, estimates, activeEstimatesForProject) {
  const fail = reason => ({ready:false,reason,plans:[]});
  if (!immutableStoredProjectOwner(project) || !Array.isArray(estimates) || typeof activeEstimatesForProject !== 'function')
    return fail('Состав активных смет объекта не подтверждён.');
  const candidates = estimates.filter(e => sameStoredProjectOwner(project,e)
    && e.status === 'Активная' && !e.isTemplate && kinds.includes(estimateKind(e)));
  if (!candidates.length) return fail('Нет активной сметы заказчика или материалов.');
  const keys = candidates.map(e => estimateKind(e) + '|' + estimatePackage(e));
  const ids = candidates.map(e => positiveStoredId(e.id));
  if (new Set(keys).size !== keys.length || ids.some(id => !id) || new Set(ids).size !== ids.length)
    return fail('Обнаружены конфликтующие активные сметы. Проверьте версии и пакеты.');
  const loaded = e => e.sectionsLoaded !== false && estimateHasLoadedSections(e)
    && Array.isArray(e.sections);
  if (!candidates.every(loaded))
    return fail('Строки активных смет ещё не загружены. Откройте смету объекта и повторите.');
  const selectedGroups = kinds.map(kind => activeEstimatesForProject(project,kind));
  if (!selectedGroups.every(Array.isArray))
    return fail('Состав активных смет объекта не подтверждён.');
  const plans = selectedGroups.flat();
  const selectedIds = plans.map(e => positiveStoredId(e?.id));
  if (selectedIds.length !== ids.length || new Set(selectedIds).size !== ids.length
      || selectedIds.some(id => !ids.includes(id)) || !plans.every(e => sameStoredProjectOwner(project,e)
        && e.status === 'Активная' && !e.isTemplate && kinds.includes(estimateKind(e)) && loaded(e)))
    return fail('Не все активные сметы подтверждены для выбранного объекта.');
  return {ready:true,reason:'',plans};
}
