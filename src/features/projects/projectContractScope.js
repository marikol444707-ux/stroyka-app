import { projectIsClosed } from '../estimates/estimateProjectScope';
import { positiveStoredId } from '../estimates/projectEstimateOwnership';

const storedCompanyId = row => positiveStoredId(row?.companyId ?? row?.company_id);

export const contractMatchesProject = (contract, project) => {
  if (!contract || !project || typeof project !== 'object') return false;
  const contractCompany = storedCompanyId(contract);
  const contractProject = positiveStoredId(contract.projectId ?? contract.project_id);
  const projectCompany = storedCompanyId(project);
  const projectId = positiveStoredId(project.id ?? project.projectId);
  if (contractCompany || contractProject) {
    return projectCompany !== null && projectId !== null
      && contractCompany === projectCompany
      && contractProject === projectId;
  }
  const contractName = contract.projectName || contract.project_name || '';
  const projectName = project.name || project.projectName || '';
  return Boolean(contractName) && contractName === projectName;
};

export const contractsForProject = (contracts, project) => (
  (Array.isArray(contracts) ? contracts : []).filter(contract => contractMatchesProject(contract, project))
);

// The company search may return an ID without a project. Follow only the
// loaded contract's stored project link, never a display name or the hit alone.
export function contractSearchTarget(hit, sources, projects, companyId) {
  const recordType = hit?.recordType;
  if (recordType !== 'contract' && recordType !== 'brigade_contract') return null;
  const contracts = recordType === 'contract' ? sources.contracts : sources.brigadeContracts;
  const id = positiveStoredId(hit?.id);
  const company = positiveStoredId(companyId);
  if (!id || !company || storedCompanyId(hit) !== company) return null;
  const matches = (contracts || []).filter(row =>
    positiveStoredId(row.id) === id && storedCompanyId(row) === company);
  if (matches.length !== 1) return null;
  const project = (projects || []).find(row => contractMatchesProject(matches[0], row));
  if (!project || (hit.projectId != null && positiveStoredId(hit.projectId) !== positiveStoredId(project.id))) {
    return null;
  }
  return {recordType, id, companyId: company, projectId: project.id, showArchive: projectIsClosed(project)};
}
