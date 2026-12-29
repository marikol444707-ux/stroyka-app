import {createStatementPreview} from './statementPreview';
import { buildPerformerContractHtml } from '../../utils/contractTemplates';
import { buildInvoicePrintPayload } from '../../utils/accountingInvoices';
import { qualityJournalLoadIssue, resolveQualityJournalProject } from '../../utils/qualityJournalScope';
import { createAppPrintBuilders, createPrintDocContext } from '../../utils/appPrintBuilders';
import { displayedProjectBudget } from '../../utils/projectBudgetDisplay';
import { passportCompanyIdentity } from '../../utils/passportCompanyIdentity';
import { qualityJournalOwnerId } from '../../utils/projectObjectLinksUtils';
import {
  buildBrigadeActDocContent,
  buildCableJournalDocContent,
  buildDailyObjectReportDocContent,
  buildHiddenActDocContent,
  buildInventoryDocContent,
  buildInvoiceDocContent,
  buildJPRDocContent,
  buildMaterialInspectionDocContent,
  buildMasterActDocContent,
  buildMovementDocContent,
  buildPassportDocContent,
  buildPositionInstructionDocContent,
  buildPrescriptionDocContent,
  buildPricelistDocContent,
  buildTBContentDoc,
  buildWorkJournalDocContent,
} from '../../utils/printDocumentBuilders';

export const createDocumentActions = ({
  companyContext,
  qualityJournalLoadState,
  accountablePayments,
  activeEstimatesForProject,
  actPayments,
  allBrigadeItems,
  calcDoorArea,
  calcDoorReveals,
  calcVat,
  calcWindowArea,
  calcWindowReveals,
  cableJournal,
  cableTypeOf,
  companyName,
  companyRequisites,
  contractRequisitesWarning,
  estimateWorkNormRequirementRows,
  estimatesList,
  expByCategory,
  generateQR,
  getRoomNetWall,
  hiddenActs,
  interimActs,
  isFinanceRole,
  isSupplyDeliveryInvoice,
  materialInspections,
  materialNormControlSummaryForProject,
  materialReconciliationRows,
  materialTransfers,
  masterProfiles,
  ownExpenses,
  prescriptionsList,
  projectPlanDone,
  projects,
  resolveContractPerformer,
  roomDoors,
  rooms,
  roomWindows,
  showPreview,
  supervisorActs,
  supplierInvoices,
  tbJournal,
  tools,
  user,
  users,
  warehouseInvoiceEstimateControl,
  warehouseInvoiceItems,
  weatherLog,
  workJournal,
}) => {
  const requireJournalSnapshot = (projectOrName, kinds) => {
    const project = resolveQualityJournalProject(projectOrName, projects);
    const issue = qualityJournalLoadIssue(qualityJournalLoadState, project, companyContext, user, kinds);
    if (issue) throw new Error(issue);
    return project;
  };
  const basePrintDocContext = createPrintDocContext({
    companyRequisites,
    companyName,
    projects,
    hiddenActs,
    workJournal,
    projectPlanDone,
    materialInspections,
    cableJournal,
    tbJournal,
    prescriptionsList,
    supplierInvoices,
    interimActs,
    supervisorActs,
    user,
  });

  // The requirement report must distinguish a complete active plan from
  // the subset available after summary loading or conflicting versions.
  const printDocContext = profile => ({...basePrintDocContext(profile),
    materialRequirementEvidence:{companyContext,estimatesList}});
  const appPrintBuilders = createAppPrintBuilders({
    printDocContext,
    projects,
    materialTransfers,
    activeEstimatesForProject,
    materialReconciliationRows,
    estimateWorkNormRequirementRows,
    materialNormControlSummaryForProject,
    workJournal,
  });

  const buildMovementDoc = (movement, items) => buildMovementDocContent(movement, items, {
    companyRequisites,
    companyName,
    userName: user?.name || '',
  });

  const buildInventoryDoc = (inv, items) => buildInventoryDocContent(inv, items, {
    companyRequisites,
    companyName,
  });

  const buildDailyObjectReportContent = (date) => buildDailyObjectReportDocContent(date, {
    companyRequisites,
    companyName,
    user,
    projects,
    workJournal,
  });

  const buildJPRContent = (projectName, profile) => buildJPRDocContent(requireJournalSnapshot(projectName), {
    companyRequisites: profile || companyRequisites,
    companyName: profile ? '' : companyName,
    projects,
    users,
    workJournal,
    hiddenActs,
    materialInspections,
    prescriptionsList,
    tbJournal,
    cableJournal,
    weatherLog,
  });

  const buildActContent = (act) => buildMasterActDocContent(act, {
    companyRequisites,
    companyName,
    masterProfiles,
    workJournal,
    actPayments,
    tools,
    ownExpenses,
    accountablePayments,
  });

  const showStatement = createStatementPreview({user,companyContext,companyRequisites,companyName,projects,showPreview});

  const buildBrigadeActContent = (bc) => buildBrigadeActDocContent(bc, {
    companyRequisites,
    companyName,
    allBrigadeItems,
  });

  const buildContractContent = (profile, contract, items = []) => {
    const performer = resolveContractPerformer(contract, profile);
    const warning = contractRequisitesWarning(performer, contract?.contractType || contract?.contractorType || performer.contractType);
    const body = buildPerformerContractHtml({
      company: companyRequisites && companyRequisites.fullName ? companyRequisites : companyName,
      performer,
      contract,
      items,
    });
    if (body.includes('Для договора не хватает')) return body;
    return warning ? '<div style="border:1px solid #f59e0b;background:#fff7ed;padding:10px 12px;margin-bottom:12px;border-radius:8px;color:#92400e"><b>Внимание:</b> ' + warning + '</div>' + body : body;
  };

  const buildHiddenActContent = (act, profile) => buildHiddenActDocContent(act, {
    companyRequisites: profile || companyRequisites,
    companyName: profile ? '' : companyName,
    projects,
  });

  // The row editor supplies project identity, not a complete project card.
  // Resolve only within the authorized project list, never by display name.
  const requireWorkJournalPrintProject = (identity, profile) => {
    const companyId = qualityJournalOwnerId(identity, 'companyId', 'company_id');
    const projectId = qualityJournalOwnerId(identity, 'id', 'projectId', 'project_id');
    if (!companyId || !projectId || companyContext?.mode !== 'company'
      || companyContext.loading || companyContext.error
      || companyId !== Number(companyContext.selectedCompanyId)
      || qualityJournalOwnerId(profile, 'companyId', 'company_id') !== companyId) {
      throw new Error('Не подтверждена принадлежность объекта выбранной компании.');
    }
    const matches = (projects || []).filter(project =>
      qualityJournalOwnerId(project, 'companyId', 'company_id') === companyId
      && qualityJournalOwnerId(project, 'id', 'projectId', 'project_id') === projectId);
    if (matches.length !== 1) throw new Error('Не удалось однозначно определить объект записи журнала. Обновите список объектов.');
    return matches[0];
  };

  const buildWorkJournalContent = (records, projectName, dateFrom, dateTo, profile) => buildWorkJournalDocContent(records,
    profile ? requireWorkJournalPrintProject(projectName, profile) : projectName, dateFrom, dateTo, {
    companyRequisites: profile || companyRequisites,
    companyName: profile ? '' : companyName,
    projects,
    customerAmountCompanyId: user?.id && companyContext?.mode==='company' && !companyContext.loading && !companyContext.error
      && Number(companyContext.selectedCompany?.companyId)===Number(companyContext.selectedCompanyId)
      && companyContext.selectedCompany?.active!==false && companyContext.selectedCompany?.companyActive!==false
      && ['директор','зам_директора','бухгалтер','сметчик','главный_инженер'].includes(companyContext.selectedCompany?.role)
      ? companyContext.selectedCompanyId : null,
  });

  const buildMaterialInspectionContent = (records, projectName, dateFrom, dateTo) => buildMaterialInspectionDocContent(records, requireJournalSnapshot(projectName, ['inspections']), dateFrom, dateTo, {
    companyRequisites,
    companyName,
    projects,
  });

  const buildCableJournalContent = (records, projectName, dateFrom, dateTo) => buildCableJournalDocContent(records, requireJournalSnapshot(projectName, ['cables']), dateFrom, dateTo, {
    companyRequisites,
    companyName,
    projects,
    cableTypeOf,
  });

  const buildPrescriptionContent = (pr) => buildPrescriptionDocContent(pr, {
    companyRequisites,
    companyName,
    project: projects.find(p => p.name === pr.projectName) || {},
  });

  const buildTBContent = (entry, profile) => buildTBContentDoc(entry, {
    companyRequisites: profile || companyRequisites,
    companyName: profile ? '' : companyName,
  });

  const buildPricelistContent = (pl, items) => buildPricelistDocContent(pl, items, {
    companyRequisites,
    companyName,
  });

  const buildPositionInstructionContent = (role, name) => buildPositionInstructionDocContent(role, name, {
    companyRequisites,
    companyName,
  });

  // The project card and accounting registry use the same budget display rule.
  const buildPassportContent = (project) => buildPassportDocContent({
    ...project,
    budget: displayedProjectBudget(project, estimatesList),
  }, {
    ...passportCompanyIdentity(project, companyContext, companyRequisites),
    rooms,
    roomWindows,
    roomDoors,
    expByCategory,
    isFinanceRole,
    getRoomNetWall,
    calcWindowArea,
    calcDoorArea,
    calcWindowReveals,
    calcDoorReveals,
  });

  const buildInvoiceContent = (inv) => {
    const invoiceRows = warehouseInvoiceItems(inv);
    const estimateControlRows = warehouseInvoiceEstimateControl(inv);
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return buildInvoiceDocContent(buildInvoicePrintPayload({
      inv,
      invoiceRows,
      estimateControlRows,
      calcVat,
      qrUrl: generateQR(origin + '/?invoice=' + inv.id + '&number=' + inv.number),
      isSupplyDelivery: isSupplyDeliveryInvoice(inv),
    }), printDocContext());
  };

  return {
    ...appPrintBuilders,
    buildExecPackageContent: (project, profile) => appPrintBuilders.buildExecPackageContent(requireJournalSnapshot(project), profile),
    buildActContent,
    buildBrigadeActContent,
    buildCableJournalContent,
    buildContractContent,
    buildDailyObjectReportContent,
    buildHiddenActContent,
    buildInventoryDoc,
    buildInvoiceContent,
    buildJPRContent,
    buildMaterialInspectionContent,
    buildMovementDoc,
    buildPassportContent,
    buildPositionInstructionContent,
    buildPrescriptionContent,
    buildPricelistContent,
    buildTBContent,
    buildWorkJournalContent,
    printDocContext,
    showStatement,
  };
};
