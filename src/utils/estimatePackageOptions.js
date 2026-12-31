import { estimateSectionsOf, isArchivedEstimate } from './estimateUtils';

const estimateProjectName = estimate => estimate?.projectName || estimate?.project_name || estimate?.project || '';
const estimatePackage = estimate => String(estimate?.workPackage || estimate?.work_package || 'Основная').trim() || 'Основная';

export const estimatePackageNames = (estimates = [], { projectName = '', projectNames = [] } = {}) => {
  const allowedProjects = new Set((projectNames || []).filter(Boolean));
  return [...new Set((estimates || [])
    .filter(estimate => {
      const name = estimateProjectName(estimate);
      if (projectName && name !== projectName) return false;
      if (allowedProjects.size && !allowedProjects.has(name)) return false;
      if (estimate?.status && estimate.status !== 'Активная') return false;
      return !isArchivedEstimate(estimate);
    })
    .flatMap(estimate => {
      const header = estimatePackage(estimate);
      const rows = estimateSectionsOf(estimate).flatMap(section => [
        section?.workPackage,
        section?.work_package,
        ...(section?.items || []).flatMap(item => [item?.workPackage, item?.work_package]),
      ]);
      return [header, ...rows].map(value => String(value || '').trim()).filter(Boolean);
    }))].sort((a, b) => a.localeCompare(b, 'ru'));
};
