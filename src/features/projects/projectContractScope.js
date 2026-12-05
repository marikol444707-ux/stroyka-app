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
