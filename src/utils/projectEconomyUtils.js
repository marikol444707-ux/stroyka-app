import {customerProgress} from '../features/customer-cabinet/progress';
import {displayedProjectBudget} from './projectBudgetDisplay';
import { journalRowMatchesProject } from '../features/work-journal/journalProjectMatch';
import { roundKopecks } from './projectEstimateItemsUtils';
import { isDirectObjectExpense, projectPaymentSettlesDirectExpense } from './projectPaymentUtils';

const positiveId = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const financeRowMatchesProject = (row, project) => {
  if (!row || !project) return false;
  const rowProjectId = positiveId(row.projectId ?? row.project_id);
  const objectId = positiveId(project.id);
  const rowCompany = positiveId(row.companyId ?? row.company_id);
  const objectCompany = positiveId(project.companyId ?? project.company_id);
  if (rowProjectId && objectId) {
    if (rowProjectId !== objectId) return false;
    if (rowCompany && objectCompany && rowCompany !== objectCompany) return false;
    return true;
  }
  const rowName = String(row.projectName ?? row.project_name ?? row.project ?? '').trim();
  const objectName = String(project.name || '').trim();
  if (!rowName || rowName !== objectName) return false;
  if (rowCompany && objectCompany && rowCompany !== objectCompany) return false;
  return true;
};

// Legacy expense entries are posted on creation and have no status.
// Never mix draft or rejected rows into posted costs.
const postedCost = row => !row.status || [
  'Подтверждено','Подтверждён','Подтверждена','Подписан','Принят','Согласовано',
  'Утверждён','Утверждена','Утверждено','Оплачено','Оплачен','Оплачена','Возмещено','Закрыт',
].includes(row.status);

export const closedAmount = project => {
  const amount=project?.signedActSummary?.total;
  return Number.isFinite(amount) ? amount : null;
};

const performedAmount = project => {
  const summary=project.estimateSummary;
  // signedActSummary describes performer settlements, not customer revenue.
  return summary?.source === 'confirmed' && Number.isFinite(summary.done) ? summary.done : null;
};

const profitAfterExpenses = (earned, expenses) => (
  earned === null ? null : roundKopecks(roundKopecks(earned) - roundKopecks(expenses))
);

export const projectProfit = (project, expenses) => profitAfterExpenses(performedAmount(project), expenses);

export const projectMaterialCost = (project, materialControlSummaryForProject) => (
  Number(materialControlSummaryForProject?.(project)?.suppliedSum || 0)
);

const estimateKey = row => String(row.estimateItemKey || row.estimate_item_key || '').trim();

const combinedWorkCost = (object, brigadeRows, journalRows) => {
  const byId = new Map();
  const byEstimate = new Map();
  for (const item of brigadeRows) {
    const id = positiveId(item.id);
    const key = estimateKey(item);
    if (id) byId.set(id, item);
    // A split estimate line alone cannot identify which contract was performed.
    if (key) byEstimate.set(key, byEstimate.has(key) ? null : item);
  }

  const confirmations = new Map();
  let total = 0;
  for (const work of journalRows || []) {
    if (work.status !== 'Подтверждено' || !journalRowMatchesProject(work, object)) continue;
    const id = positiveId(work.contractItemId ?? work.contract_item_id);
    const item = id ? byId.get(id) : byEstimate.get(estimateKey(work));
    const amount = workExecutionTotalValue(work);
    if (item) confirmations.set(item, (confirmations.get(item) || 0) + amount);
    else total += amount;
  }

  for (const item of brigadeRows) {
    const accrued = Number(item.doneQuantity) * Number(item.priceBrigade || 0);
    // A partial journal for this line must not erase its other accrued volume.
    total += confirmations.has(item) ? Math.max(accrued, confirmations.get(item)) : accrued;
  }
  return total;
};

export const projectLaborCost = ({ project, projectName, allBrigadeItems = [], workJournal = [], staff = [], piecework = [], calcSalary = () => 0 }) => {
  const object = project || { name: projectName };
  const brigadeRows = (allBrigadeItems || [])
    .filter(item => postedCost(item) && financeRowMatchesProject(item, object) && Number(item.doneQuantity || 0) > 0);
  const brigadeCost = combinedWorkCost(object, brigadeRows, workJournal);
  const salaryCost = (staff || [])
    .filter(person => financeRowMatchesProject(person, object))
    .reduce((sum, person) => sum + Number(calcSalary(person) || 0), 0);
  const pieceworkCost = (piecework || [])
    .filter(item => postedCost(item) && financeRowMatchesProject(item, object))
    .reduce((sum, item) => sum + Number(item.total || 0), 0);
  return roundKopecks(brigadeCost + salaryCost + pieceworkCost);
};

export const projectExpenseCategories = ({
  project,
  projectName,
  expenseCategories = [],
  materialControlSummaryForProject,
  allBrigadeItems = [],
  workJournal = [],
  staff = [],
  piecework = [],
  calcSalary = () => 0,
  manualExpenses = [],
  accountablePayments = [],
  projectPayments = [],
}) => {
  const result = {};
  (expenseCategories || []).forEach(category => {
    result[category.id] = 0;
  });
  result.materials = projectMaterialCost(project, materialControlSummaryForProject);
  result.works = projectLaborCost({ project, projectName, allBrigadeItems, workJournal, staff, piecework, calcSalary });
  const settledOwnExpenseIds = new Set();
  (projectPayments || []).forEach(payment => {
    if (!projectPaymentSettlesDirectExpense(payment, manualExpenses)) return;
    const ownId = positiveId(payment.ownExpenseId ?? payment.own_expense_id);
    if (ownId) settledOwnExpenseIds.add(ownId);
  });

  (manualExpenses || []).filter(item => postedCost(item) && financeRowMatchesProject(item, project || { name: projectName })).forEach(item => {
    const ownId = positiveId(item.ownExpenseId ?? item.own_expense_id);
    if (ownId && settledOwnExpenseIds.has(ownId)) return;
    const category = String(item.category || 'other').trim() || 'other';
    result[category] = (result[category] || 0) + Number(item.amount || 0);
  });

  // Approved estimate changes affect contract revenue, never posted costs.
  (accountablePayments || []).filter(item => financeRowMatchesProject(item, project || { name: projectName })).forEach(item => {
    result.accountable = (result.accountable || 0) + Number(item.spentAmount || 0);
  });

  return result;
};

export const projectBudgetSpentSummary = (project, categories = {}) => {
  if (!project) return { works: 0, materials: 0, unexpected: 0, other: 0, total: 0 };
  const total = Object.values(categories || {}).reduce((sum, value) => sum + Number(value || 0), 0);
  const other = total - (categories.works || 0) - (categories.materials || 0) - (categories.unexpected || 0);
  return {
    works: categories.works || 0,
    materials: categories.materials || 0,
    unexpected: categories.unexpected || 0,
    other:roundKopecks(other),
    total:roundKopecks(total),
  };
};

export const workExecutionTotalValue = (work) => (
  Number(work?.executionTotal ?? work?.execution_total ?? 0)
);

export const workCustomerTotalValue = (work) => (
  Number(work?.customerTotal ?? work?.customer_total ?? work?.total ?? 0)
);

export const projectFactSpentValue = ({
  project,
  workJournal = [],
  allBrigadeItems = [],
  materials = [],
} = {}) => {
  if (!project) return { works: 0, materials: 0, total: 0 };
  const journalRows = (workJournal || [])
    .filter(work => work.status==='Подтверждено' && journalRowMatchesProject(work, project));
  const brigadeRows = (allBrigadeItems || [])
    .filter(item => postedCost(item) && financeRowMatchesProject(item, project) && Number(item.doneQuantity || 0) > 0);
  const claimedBrigadeIds = new Set(journalRows.map(work => Number(work.contractItemId || work.contract_item_id)).filter(id => id > 0));
  const claimedEstimateKeys = new Set(journalRows.map(work => String(work.estimateItemKey || work.estimate_item_key || '').trim()).filter(Boolean));
  const journal = journalRows.reduce((sum, work) => sum + Number(work.executionTotal ?? work.execution_total ?? work.total ?? 0), 0);
  const brigades = brigadeRows
    .filter(item => {
      const itemId = Number(item.id);
      const key = String(item.estimateItemKey || item.estimate_item_key || '').trim();
      if (itemId > 0 && claimedBrigadeIds.has(itemId)) return false;
      if (key && claimedEstimateKeys.has(key)) return false;
      return true;
    })
    .reduce((sum, item) => sum + Number(item.doneQuantity || 0) * Number(item.priceSmeta || 0), 0);
  const works = journal + brigades;
  const materialTotal = (materials || [])
    .filter(material => financeRowMatchesProject(material, project))
    .reduce((sum, material) => sum + Number(material.quantity || 0) * Number(material.price || 0), 0);
  return { works, materials: materialTotal, total: works + materialTotal };
};

export const buildProjectEconomy = ({
  project,
  projectPlanDone = () => ({ plan: 0, done: 0 }),
  activeEstimatesForProject = () => [],
  estimatePackage = () => '',
  materialControlSummaryForProject = () => ({}),
  projectBudgetSpent = () => ({ works: 0, materials: 0, unexpected: 0, other: 0 }),
  workJournal = [],
} = {}) => {
  if (!project) return null;
  const planDone = projectPlanDone(project);
  const activeEstimates = activeEstimatesForProject(project, 'Заказчик');
  const packages = [...new Set(activeEstimates.map(est => estimatePackage(est)).filter(Boolean))];
  const materialSummary = materialControlSummaryForProject(project);
  const spent = projectBudgetSpent(project);
  const projectWorks = (workJournal || []).filter(work => journalRowMatchesProject(work, project));
  const confirmedWorks = projectWorks.filter(work => work.status === 'Подтверждено');
  const pendingWorks = projectWorks.filter(work => !work.status || work.status === 'На проверке' || work.status === 'Автоматически из сметы');
  const executionConfirmed = confirmedWorks.reduce((sum, work) => sum + workExecutionTotalValue(work), 0);
  const executionPending = pendingWorks.reduce((sum, work) => sum + workExecutionTotalValue(work), 0);
  const customerClosed = performedAmount(project);
  const legacyWorkCost = Math.max(0, Number(spent.works || 0) - executionConfirmed);
  const otherCost = Number(spent.other || 0) + Number(spent.unexpected || 0);
  const currentCost = executionConfirmed + legacyWorkCost + Number(spent.materials || 0) + otherCost;
  const forecastCost = executionConfirmed + executionPending + legacyWorkCost + Number(spent.materials || 0) + otherCost;

  const marginClosed = profitAfterExpenses(customerClosed, spent.total ?? currentCost);

  return {
    customerPlan: Number(planDone.plan || 0),
    customerClosed,
    customerProgress: customerClosed===null ? null : Number(planDone.plan || 0) > 0 ? (customerClosed / Number(planDone.plan)) * 100 : 0,
    activeEstimates: activeEstimates.length,
    packages,
    confirmedWorks: confirmedWorks.length,
    pendingWorks: pendingWorks.length,
    executionConfirmed,
    executionPending,
    legacyWorkCost,
    materialPlan: Number(materialSummary?.planSum || 0),
    materialRows: Number(materialSummary?.planRows?.length || 0),
    materialCost: Number(spent.materials || 0),
    otherCost,
    marginClosed,
    marginClosedPct: customerClosed===null ? null : customerClosed > 0 ? (marginClosed / customerClosed) * 100 : 0,
    marginForecast: Number(planDone.plan || 0) - forecastCost,
  };
};

// The saved percentage can be visible even when the role cannot read estimate totals.
export function projectProgressReading(project, projectPlanDone) {
  const basis = project?.estimateSummary ?? projectPlanDone?.(project);
  if ((basis?.source === 'confirmed' || basis?.source === 'partial') && Number.isFinite(basis.percent)) {
    return { percent: basis.percent, label: basis.source === 'partial'
      ? 'По связанным работам журнала; есть работы без связи со сметой'
      : 'По подтверждённым записям ЖПР (журнала производства работ)' };
  }
  if (basis?.source === 'unlinked') return { percent: null, label: 'Есть работы без связи со сметой' };
  if (basis?.source === 'conflict') return { percent: null, label: 'Уточните активную смету' };
  if (basis?.source === 'invalid' || basis?.source === 'confirmed') {
    return { percent: null, label: 'Нет данных для расчёта' };
  }
  const value = project?.progress;
  if (value == null || value === '' || !Number.isFinite(Number(value))) {
    return { percent: null, label: 'Оценка не указана' };
  }
  return { percent: Math.max(0, Math.min(100, Number(value))), label: 'Ручная оценка' };
}

export const projectRealProgressValue = ({
  project,
  projectPlanDone = () => ({ plan: 0, done: 0 }),
} = {}) => {
  if (!project) return 0;
  const { plan, done, percent } = projectPlanDone(project);
  if (percent != null) return percent;
  const planned = Number(plan);
  const completed = Number(done);
  if (Number.isFinite(planned) && planned > 0) {
    if (!Number.isFinite(completed) || completed <= 0) return 0;
    const pct = Math.min(1, completed / planned) * 100;
    return pct < 1 ? 1 : Math.round(pct);
  }
  // Spending measures budget consumption, not completed construction work.
  const stored = Number(project.progress);
  return Number.isFinite(stored) ? Math.max(0, Math.min(100, stored)) : 0;
};

export const expenseBasis = 'Работы, принятые материалы, прямые расходы и израсходованный подотчёт. Изменения сметы не входят в расходы';

export function portfolioTotals(projects, estimates, categories) {
  const budget=roundKopecks(projects.reduce((s,p)=>s+displayedProjectBudget(p,estimates),0));
  const expenses=roundKopecks(projects.reduce((s,p)=>s+roundKopecks(projectBudgetSpentSummary(p,categories(p)).total),0));
  const amounts=projects.map(closedAmount);
  const closed=amounts.includes(null) ? null : roundKopecks(amounts.reduce((s,n)=>s+n,0));
  const performed=projects.map(performedAmount);
  const earned=performed.includes(null) ? null : roundKopecks(performed.reduce((s,n)=>s+n,0));
  return {budget,expenses,closed,profit:profitAfterExpenses(earned,expenses)};
}

// The project totals already include posted expenses attached by id or by
// legacy project name. Only explicitly unassigned costs belong on top.
export function companyExpenseSummary(projects, manualExpenses, ownExpenses, selectedCompanyId) {
  const company = positiveId(selectedCompanyId);
  const owner = row => positiveId(row.companyId ?? row.company_id);
  const receiptKey = (row, id) => owner(row) && positiveId(id) ? owner(row) + ':' + positiveId(id) : null;
  const reimbursed = new Set();
  for (const receipt of ownExpenses || []) {
    if (receipt.status !== 'Возмещено' || receipt.linkedExpenseId || receipt.linkedWarehouseInvoiceId
        || receipt.projectId || String(receipt.projectName || '').trim()) continue;
    const key = receiptKey(receipt, receipt.id);
    if (key) reimbursed.add(key);
  }

  let direct = 0;
  let overhead = 0;
  const counted = new Set();
  for (const row of manualExpenses || []) {
    if (!postedCost(row) || (company && owner(row) !== company)) continue;
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) continue;
    if (positiveId(row.projectId ?? row.project_id) || String(row.projectName || row.project_name || row.project || '').trim()) {
      if (isDirectObjectExpense(row) && projects.some(project => financeRowMatchesProject(row, project))) direct += amount;
      continue;
    }
    // A staff receipt is mirrored in expenses before approval. It is not a
    // second company cost when it already has a separate original document.
    if (!isDirectObjectExpense(row) && !reimbursed.delete(receiptKey(row, row.ownExpenseId ?? row.own_expense_id))) continue;
    const key = receiptKey(row, row.id);
    if (key && counted.has(key)) continue;
    if (key) counted.add(key);
    overhead += amount;
  }
  return { direct: roundKopecks(direct), overhead: roundKopecks(overhead) };
}

export function confirmedProgress(project, estimates, journal) {
  return customerProgress(project, estimates.map(e=>({...e,sectionsLoaded:e.sectionsLoaded ?? Array.isArray(e.sections)})), journal);
}
