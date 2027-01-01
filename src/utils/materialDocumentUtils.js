import { journalRowMatchesProject } from '../features/work-journal/journalProjectMatch';
import { immutableStoredProjectOwner, uniqueStoredProjectForName, sameStoredProjectOwner } from '../features/estimates/projectEstimateOwnership';
import {
  estimateImportedPlanMeasure,
  estimateMaterialPlanIssue,
  estimateSectionsOf,
  isEstimateMaterialItem,
  linkEstimateResourcesToWorks,
  normalizeEstimateWorkingItem,
} from './estimateUtils';
import { toNum } from './measureUtils';
import { materialPlanProof } from './materialPlanProof';
import { summarizeProjectMaterialRequirements } from './materialRequirementTotals';
import { passportCompanyIdentity } from './passportCompanyIdentity';
import {
  buildM8DocContent,
  buildM29DocContent,
  buildMaterialRequirementDocContent,
} from './printDocumentBuilders';

export const parseJournalMaterialsValue = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
};

export const buildWorkMaterialSelectionRow = (material = {}, quantity = '') => ({
  name: material.name,
  personalOnly: !!material.personalOnly,
  sourcePreference: material.sourcePreference || 'auto',
  quantity,
  unit: material.unit || 'шт',
  workPackage: material.workPackage || '',
  autoNorm: !!material.autoNorm,
  normQuantity: material.normQuantity || '',
  normSource: material.normSource || '',
  normRuleId: material.normRuleId || material.ruleId || '',
  normThicknessMm: material.normThicknessMm || material.thicknessMm || '',
});

export const packageMatches = (candidatePackage = '', workPackage = '') => {
  const candidate = String(candidatePackage || '').trim();
  const required = String(workPackage || '').trim();
  if (!required) return true;
  return candidate === required;
};

export const buildWarehouseInvoiceItems = (
  invoice,
  {
    materials = [],
    warehouseMain = [],
    materialInspections = [],
    history = [],
  } = {},
) => {
  const direct = Array.isArray(invoice?.items) ? invoice.items.filter(item => (item?.name || '').trim()) : [];
  if (direct.length > 0) return { items: direct, reconstructed: false, source: '' };
  const norm = (value) => String(value || '').toLowerCase().replace(/[.,;:()«»"']/g, ' ').replace(/\s+/g, ' ').trim();
  const place = invoice?.location === 'Основной склад' ? 'Основной склад' : (invoice?.project || invoice?.location || '');
  const metaFor = (name, workPackage = '') => {
    const normalizedName = norm(name);
    const pkg = String(workPackage || '').trim();
    const projectItems = (materials || []).filter(material => material.project === place && (!pkg || String(material.workPackage || material.work_package || '').trim() === pkg));
    const pools = [...projectItems, ...(materials || []), ...(warehouseMain || [])];
    return pools.find(material => norm(material.name) === normalizedName)
      || pools.find(material => normalizedName && (norm(material.name).includes(normalizedName) || normalizedName.includes(norm(material.name))))
      || {};
  };
  const rowsFromInspections = (materialInspections || [])
    .filter(inspection => String(inspection.invoiceId || '') === String(invoice?.id || ''))
    .map(inspection => {
      const workPackage = inspection.workPackage || inspection.work_package || '';
      const meta = metaFor(inspection.materialName, workPackage);
      const price = Number(meta.price || 0);
      const qty = Number(inspection.quantity || 0);
      return {
        name: inspection.materialName || '',
        category: meta.category || '',
        quantity: qty,
        unit: inspection.unit || meta.unit || 'шт',
        price,
        total: qty * price,
        workPackage,
      };
    })
    .filter(item => item.name && item.quantity > 0);
  if (rowsFromInspections.length > 0) return { items: rowsFromInspections, reconstructed: true, source: 'журнала входного контроля' };

  const byName = {};
  const invoiceDate = String(invoice?.date || '').slice(0, 10);
  (history || [])
    .filter(row => String(row.date || '').slice(0, 10) === invoiceDate && (row.project || '') === place)
    .filter(row => String(row.type || '').toLowerCase().includes('приход') && !String(row.type || '').toLowerCase().includes('откат'))
    .forEach(row => {
      const workPackage = row.workPackage || row.work_package || '';
      const key = norm(row.material) + '|' + workPackage;
      if (!key) return;
      const meta = metaFor(row.material, workPackage);
      if (!byName[key]) byName[key] = { name: row.material || '', category: meta.category || '', quantity: 0, unit: meta.unit || 'шт', price: Number(meta.price || 0), total: 0, workPackage };
      byName[key].quantity += Number(row.quantity || 0);
      byName[key].total = byName[key].quantity * Number(byName[key].price || 0);
    });
  const rowsFromHistory = Object.values(byName).filter(item => item.name && item.quantity > 0);
  return { items: rowsFromHistory, reconstructed: rowsFromHistory.length > 0, source: 'истории склада' };
};

export const buildM8Rows = ({
  project,
  masterName = '',
  periodFrom = '',
  periodTo = '',
  materialTransfers = [],
  activeEstimates = [],
  legacyNameMatchAllowed = true,
} = {}) => {
  const projectName = typeof project === 'string' ? project : (project?.name || '');
  const projectId = Number(typeof project === 'object' ? project?.id : 0) || null;
  const ownerId = Number(project?.companyId ?? project?.company_id) || null;
  const day = value => String(value || '').slice(0, 10);
  const inRange = value => {
    const date = day(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && (!periodFrom || date >= periodFrom) && (!periodTo || date <= periodTo);
  };
  const inCompany = (record, snapshotOwner) => {
    if (!ownerId) return true;
    const ids = [record.companyId ?? record.company_id, snapshotOwner].filter(id => id != null);
    return ids.length > 0 && ids.every(id => Number(id) === ownerId);
  };
  const keyOf = (name, unit) => JSON.stringify([String(name || '').trim().toLowerCase(), String(unit || '').trim().toLowerCase()]);
  const issueDate = transfer => transfer.issuePartySnapshot?.document?.date || transfer.transferDate || transfer.date;
  const matchesProject = transfer => {
    const ids = [transfer?.issuePartySnapshot?.project?.id, transfer?.projectId ?? transfer?.project_id].filter(id => id != null);
    return projectId && ids.length ? ids.every(id => Number(id) === projectId) : legacyNameMatchAllowed && transfer.projectName === projectName;
  };
  const transfers = (materialTransfers || []).filter(transfer => (
    inCompany(transfer, transfer.issuePartySnapshot?.company?.companyId)
    && matchesProject(transfer)
    && (transfer.status || 'Активна') !== 'Аннулирована'
    && (!masterName || (transfer.receiptPartySnapshot?.receiver?.name || transfer.issuePartySnapshot?.intendedReceiver?.name || transfer.toPerson) === masterName)
    && inRange(issueDate(transfer))
  ));
  const byMaterial = Object.create(null);
  const rowFor = (name, unit) => byMaterial[keyOf(name, unit)] ||= { name, unit, limit: 0, hasPlan: false, issued: 0, accepted: 0, pending: 0, historical: 0, operations: [], incomplete: false };

  transfers.forEach(transfer => {
    const material = transfer.issuePartySnapshot?.material || {};
    const name = material.name || transfer.materialName || '';
    const unit = material.unit || transfer.unit || '';
    if (!String(name).trim()) return;
    const row = rowFor(name, unit);
    const raw = transfer.issuePartySnapshot ? material.quantity : transfer.quantity;
    const quantity = Number(raw);
    if (!unit || raw == null || String(raw).trim() === '' || !Number.isFinite(quantity) || quantity <= 0) {
      row.incomplete = true;
      return;
    }
    const issue = transfer.issuePartySnapshot;
    const receiver = transfer.receiptPartySnapshot?.receiver || issue?.intendedReceiver;
    row.operations.push({
      id: issue?.document?.transferId ?? transfer.id,
      date: day(issueDate(transfer)), quantity,
      warehouse: issue?.document?.fromLocation || transfer.fromLocation || '',
      receiver: receiver?.name || transfer.toPerson || '',
      receiverId: receiver?.userId ?? receiver?.employeeId,
      signed: Boolean(transfer.signed), historical: !issue,
    });
    row.issued += quantity;
    if (transfer.signed) row.accepted += quantity;
    else row.pending += quantity;
    if (!issue) row.historical += quantity;
  });

  (activeEstimates || []).filter(estimate => !ownerId || sameStoredProjectOwner(project, estimate)).forEach(estimate => (
    linkEstimateResourcesToWorks(estimateSectionsOf(estimate)).forEach(section => (
      (section.items || []).forEach(rawItem => {
        const item = normalizeEstimateWorkingItem(rawItem, section.name);
        if (!isEstimateMaterialItem(item, section.name)) return;
        if (estimateMaterialPlanIssue(item, section.name)) return;
        const planMeasure = estimateImportedPlanMeasure(item);
        const limit = toNum(planMeasure.qty);
        if (limit <= 0) return;
        if (!String(item.name || '').trim() || !Number.isFinite(limit)) return;
        const row = rowFor(item.name, planMeasure.unit || item.unit || '');
        row.limit += limit;
        row.hasPlan = true;
      })
    ))
  ));

  return Object.values(byMaterial).map(row => ({
    ...row, operations: row.operations.sort((a,b) => a.date.localeCompare(b.date) || Number(a.id || 0) - Number(b.id || 0)),
  })).sort((a,b) => a.name.localeCompare(b.name, 'ru') || a.unit.localeCompare(b.unit, 'ru'));
};

// normQuantity is the stored requirement for this work volume, not a unit rate.
// The full project estimate and movements are reference data, not consumption.
const materialKey = (name, unit) => JSON.stringify([name.trim().toLowerCase(), unit.trim().toLowerCase()]);

// Historical M-29 exports contained an occasional "л" abbreviation for sheet
// materials. Normalize only an unambiguous sheet-material token for display;
// stored movement and journal units remain untouched. Deliberately avoid
// generic fragments such as "плит" so liquid products like "грунтовка для плитки"
// remain in litres.
const M29_SHEET_TERMS = ['лист', 'гкл', 'гипсокартон', 'фанер', 'осб', 'дсп', 'цсп'];
const M29_LIQUID_TERMS = ['грунтовк', 'краск', 'эмал', 'лак', 'кле', 'гермет', 'праймер', 'мастик', 'раствор'];
const isM29SheetMaterial = name => {
  const tokens = String(name || '').toLocaleLowerCase('ru')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (M29_LIQUID_TERMS.some(term => tokens.some(token => token.startsWith(term)))) return false;
  return tokens.some(token => M29_SHEET_TERMS.some(term => token === term || token.startsWith(term)));
};
export const m29DisplayUnit = (name, unit) => {
  const raw = String(unit || '').trim();
  return ['л', 'л.'].includes(raw.toLowerCase()) && isM29SheetMaterial(name)
    ? 'лист'
    : raw;
};
const amount = value => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim().replace(',', '.');
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? n : null;
};

export const buildM29Rows = ({
  project, projects, periodFrom = '', periodTo = '', activeEstimates = [],
  materialTransfers = [], workJournal = [], legacyNameMatchAllowed = true,
} = {}) => {
  const ownerId = Number(project?.companyId ?? project?.company_id);
  const scope = typeof project === 'string' ? {name:project} : project;
  const rows = new Map();
  for (const item of buildM8Rows({project,periodFrom,periodTo,activeEstimates,materialTransfers,legacyNameMatchAllowed})) {
    const {name,unit,limit,hasPlan,issued,accepted,pending,historical,incomplete} = item;
    const displayUnit = m29DisplayUnit(name, unit);
    const key = materialKey(name, displayUnit);
    const existing = rows.get(key);
    if (existing) {
      existing.plan = existing.plan == null ? (hasPlan ? limit : null)
        : (hasPlan ? existing.plan + limit : existing.plan);
      existing.issued += issued;
      existing.accepted += accepted;
      existing.pending += pending;
      existing.historical += historical;
      existing.incomplete = existing.incomplete || incomplete;
    } else {
      rows.set(key, {name,unit:displayUnit,plan:hasPlan ? limit : null,issued,accepted,pending,historical,
        incomplete, fact:null, norm:null, works:[], unapproved:null});
    }
  }
  for (const work of workJournal || []) {
    const day = String(work.date || '').slice(0,10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (periodFrom && day < periodFrom) || (periodTo && day > periodTo)) continue;
    if (ownerId && Number(work.companyId ?? work.company_id) !== ownerId) continue;
    if (!legacyNameMatchAllowed && !(work.projectId ?? work.project_id)) continue;
    if (!journalRowMatchesProject(work,scope,projects)) continue;
    const confirmed = ['Подтверждено','Принято'].includes(work.status);
    // In v2 rejecting work does not undo a physical write-off.
    if (!confirmed && Number(work.materialAccountingVersion ?? work.material_accounting_version) !== 2) continue;
    const raw = work.materialsUsed ?? work.materials_used;
    if (!raw) continue;
    let materials;
    try { materials = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { materials = null; }
    if (!Array.isArray(materials)) throw new Error('Проверьте список материалов в журнале работ.');
    for (const material of materials) {
      const name = String(material?.name || '').trim(), unit = String(material?.unit || '').trim();
      const actual = amount(material?.quantity);
      if (!name || !unit || actual == null) throw new Error('Проверьте наименование, единицу и расход материала в журнале работ.');
      const displayUnit = m29DisplayUnit(name, unit);
      const key = materialKey(name, displayUnit);
      if (!rows.has(key)) rows.set(key,{name,unit:displayUnit,plan:null,issued:0,accepted:0,pending:0,historical:0,
        fact:null,norm:null,works:[],unapproved:null});
      const row = rows.get(key);
      if (!confirmed) {
        row.unapproved = (row.unapproved ?? 0) + actual;
        continue;
      }
      const norm = amount(material.normQuantity ?? material.norm_quantity);
      row.fact = (row.fact ?? 0) + actual;
      row.works.push({
        id:work.id, date:day, name:work.description || work.estimateItemName, unit:String(work.unit || '').trim(),
        volume:amount(work.quantity), norm:norm > 0 ? norm : null,
        source:material.normSource || material.normRuleId, reason:material.overNormReason,
      });
    }
  }
  return [...rows.values()].map(row => {
    // A missing norm on even one row makes the comparison incomplete.
    if (row.works.length && row.works.every(work=>work.norm != null)) {
      row.norm = row.works.reduce((sum,work)=>sum+work.norm,0);
    }
    return row;
  }).sort((a,b)=>a.name.localeCompare(b.name,'ru') || a.unit.localeCompare(b.unit,'ru'));
};

export const buildM8ReportContent = ({
  project,
  masterName,
  periodFrom,
  periodTo,
  projects = [],
  materialTransfers = [],
  activeEstimatesForProject = () => [],
  printDocContext = {},
} = {}) => {
  const matches = (projects || []).filter(row => row.name === project);
  const selectedProject = project && typeof project === 'object' ? project : matches.length === 1 ? matches[0] : null;
  const ownerId = Number(selectedProject?.companyId ?? selectedProject?.company_id);
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0 || !Number.isSafeInteger(Number(selectedProject?.id)) || Number(selectedProject.id) <= 0) {
    return '<p role="alert">Выберите объект и компанию для печати М-8.</p>';
  }
  const projectName = selectedProject.name;
  const legacyNameMatchAllowed = (projects || []).filter(row => row.name === projectName).length <= 1;
  const rows = buildM8Rows({
    project: selectedProject,
    masterName,
    periodFrom,
    periodTo,
    materialTransfers,
    activeEstimates: activeEstimatesForProject(selectedProject, 'Заказчик'),
    legacyNameMatchAllowed,
  });
  const scopedRequisites = Number(printDocContext.companyRequisites?.companyId) === ownerId
    ? printDocContext.companyRequisites : {};
  return buildM8DocContent({ projectName, masterName, periodFrom, periodTo, rows }, {companyRequisites: scopedRequisites});
};

export const buildMaterialRequirementReportContent = ({
  projectName,
  projects = [],
  activeEstimatesForProject = () => [],
  materialReconciliationRows = () => [],
  estimateWorkNormRequirementRows = () => [],
  materialNormControlSummaryForProject = () => ({overRows:[],withoutNormRows:[]}),
  printDocContext = {},
} = {}) => {
  const project = uniqueStoredProjectForName(projects, projectName);
  const owner = immutableStoredProjectOwner(project);
  if (!owner) return '<p role="alert">Выберите однозначный объект и компанию для ведомости потребности.</p>';
  const evidence = printDocContext.materialRequirementEvidence;
  const identity = passportCompanyIdentity(project,evidence?.companyContext,printDocContext.companyRequisites);
  if (!identity.companyRequisites.fullName && !identity.companyName)
    return '<p role="alert">Не удалось подтвердить организацию выбранной компании. Ведомость недоступна.</p>';
  const proof = materialPlanProof(project,evidence?.estimatesList,activeEstimatesForProject);
  if (!proof.ready) return '<p role="alert">Ведомость потребности недоступна. ' + proof.reason + '</p>';
  const rows = materialReconciliationRows(project);
  if (!Array.isArray(rows) || !rows.length)
    return '<p role="status">Нет подтверждённых строк материалов для ведомости. Проверьте загрузку плана и движений; нулевой остаток не подтверждён.</p>';
  return buildMaterialRequirementDocContent({
    projectName: owner.projectName,
    activeEstimates: proof.plans,
    rows: summarizeProjectMaterialRequirements(rows),
    normRows: estimateWorkNormRequirementRows(project),
    normCtrl: materialNormControlSummaryForProject(projectName),
  }, identity);
};

export const buildM29ReportContent = ({
  project,
  periodFrom,
  periodTo,
  projects = [],
  materialTransfers = [],
  workJournal = [],
  activeEstimatesForProject = () => [],
  printDocContext = {},
} = {}) => {
  const selectedProject = typeof project === 'object' ? project : uniqueStoredProjectForName(projects,project);
  const owner = immutableStoredProjectOwner(selectedProject);
  if (!owner) return '<p role="alert">Выберите объект и компанию для печати М-29.</p>';
  const projectName = owner.projectName;
  const requisites = printDocContext.companyRequisites;
  const scoped = Number(requisites?.companyId) === owner.companyId ? requisites : {};
  const legacyNameMatchAllowed = projects.filter(row => row.name === projectName).length === 1;
  let rows;
  try {
    rows = buildM29Rows({
      project:selectedProject, projects, periodFrom, periodTo, materialTransfers, workJournal,
      activeEstimates:activeEstimatesForProject(selectedProject, 'Заказчик'), legacyNameMatchAllowed,
    });
  } catch {
    return '<p role="alert">Не удалось сверить расход. Проверьте материалы, единицы и количества в журнале работ.</p>';
  }
  return buildM29DocContent({projectName,periodFrom,periodTo,rows}, {companyRequisites:scoped});
};
