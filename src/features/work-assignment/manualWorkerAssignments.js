// Manual items have explicit server-owned lineage. An empty estimate key is
// not sufficient: legacy/pricelist rows must not become one-off assignments.
const WORKER_ROLES = ['мастер', 'субподрядчик', 'бригадир'];
const terminal = new Set(['Аннулирован', 'Удалён', 'Удален', 'Прекращён', 'Прекращен', 'Расторгнут', 'Завершён', 'Завершен', 'Закрыт']);
const id = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const packageOf = row => String(row?.workPackage || '').trim() || 'Основная';

export function manualWorkerAssignments({user, context, project, items = [], contracts = []}) {
  const companyId = id(context?.selectedCompanyId);
  const projectId = id(project?.id);
  const workerId = id(user?.id);
  const member = context?.selectedCompany;
  if (!companyId || !projectId || !workerId || context?.mode !== 'company'
      || !context.context || context.loading || context.error
      || id(member?.companyId) !== companyId || member.active === false || member.companyActive === false
      || !WORKER_ROLES.includes(user?.role) || !WORKER_ROLES.includes(member.role)
      || id(project.companyId ?? project.company_id) !== companyId) return [];
  const ownContracts = new Map(), repeatedContracts = new Set();
  for (const contract of contracts) {
    const contractId = id(contract?.id);
    if (!contractId) continue;
    if (ownContracts.has(contractId)) repeatedContracts.add(contractId);
    ownContracts.set(contractId, contract);
  }
  const counts = new Map();
  for (const item of items) {
    const itemId = id(item?.id);
    if (itemId) counts.set(itemId, (counts.get(itemId) || 0) + 1);
  }
  return items.filter(item => {
    const itemId = id(item?.id), contractId = id(item?.contractId);
    const contract = ownContracts.get(contractId);
    return itemId && counts.get(itemId) === 1 && contractId && !repeatedContracts.has(contractId)
      && item.sourceType === 'manual' && !item.estimateItemKey && packageOf(item) !== 'Прайс'
      && id(item.companyId) === companyId && id(item.projectId) === projectId
      && contract && id(contract.companyId) === companyId && id(contract.projectId) === projectId
      && id(contract.contractorId) === workerId && contract.status && !terminal.has(contract.status)
      && packageOf(item) === packageOf(contract);
  }).map(item => ({
    contractItemId: id(item.id), contractId: id(item.contractId), companyId, projectId,
    name: item.name, unit: item.unit, quantity: item.quantity, confirmedQuantity: item.doneQuantity,
    workPackage: packageOf(item), priceBrigade: item.priceBrigade,
    sourceType: 'manual',
  }));
}
