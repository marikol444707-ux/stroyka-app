import {confirmedProgress} from '../../utils/projectEconomyUtils';
import React from 'react';
import EstimateReconciliationsPanel from '../../components/EstimateReconciliationsPanel';
import EstimateMeasurementComparisonPanel from '../../components/EstimateMeasurementComparisonPanel';
import WorkJournalEstimateReconciliationPanel from '../../components/WorkJournalEstimateReconciliationPanel';
import {
  estimateKind,
  estimatePackage,
  estimateSectionsOf,
  estimateTotal,
  estimateWorkKeyForItem,
  isArchivedEstimate,
  isGlobalEstimateTemplate,
  normalizeEstimateItemType,
} from '../../utils/estimateUtils';
import { sameStoredProjectOwner } from './projectEstimateOwnership';
import {
  estimateMeasurementComparisonSummaryFor,
  projectMeasurementBasisTotalsFor,
} from '../../utils/estimateMeasurementComparisonUtils';
import {
  buildEstimateMeasurementComparisonDocContent,
  buildWorkJournalEstimateReconciliationDocContent,
} from '../../utils/printDocumentBuilders';
import {
  estimateItemOptionsFromActiveEstimates,
  ks2ItemsFromActiveEstimates,
  projectPlanDoneFor,
} from '../../utils/projectEstimateItemsUtils';
import { workJournalEstimateSummaryFor } from '../../utils/workJournalEstimateReconciliationUtils';
import {
  estimateChangeRowsForDocsFromList,
  estimateChangesForNewEstimateFromList,
  includableEstimateChangesForProject,
} from '../../utils/estimateChangeUtils';
import { canManageEstimateForContext } from './estimateAccess';

export function createProjectEstimateRuntime({
  ESTIMATE_PACKAGES,
  activeTabActions,
  approveEstimateReconciliation,
  approveProjectBudgetAdjustment,
  companyContext,
  createEstimateChangeFromComparisonRow,
  createEstimateReconciliation,
  estimateChangeForComparisonRow,
  estimateReconciliationsForProject,
  estimatesList,
  loadBudgetAdjustmentPreview,
  loadProjectBudgetAdjustments,
  openEstimateReconciliationPreview,
  openProjectEstimateDiffSummary,
  onBudgetAdjustmentApplied,
  projects,
  rooms,
  roomDoors,
  roomWindows,
  showPreview,
  unexpectedWorksList,
  user,
  visibleEstimatesForCurrentUser,
  workJournal,
  workJournalEstimateStatusMeta,
}) {
  const activeEstimatesForProject = (p, kind = 'Заказчик', sourceEstimates = null) => {
    const groups = {};
    visibleEstimatesForCurrentUser(sourceEstimates || estimatesList || [])
      .filter(e => (
        sameStoredProjectOwner(p, e)
        && estimateKind(e) === kind
        && e.status === 'Активная'
        && !isArchivedEstimate(e)
      ))
      .forEach(e => {
        const k = estimatePackage(e);
        if (!groups[k]) groups[k] = [];
        groups[k].push(e);
      });
    return Object.values(groups)
      .map(items => items.length === 1 ? items[0] : null)
      .filter(Boolean);
  };

  const renderEstimateReconciliationsPanel = (p) => {
    const recs = estimateReconciliationsForProject(p.name);
    const projectEstimates = visibleEstimatesForCurrentUser(estimatesList)
      .filter(e => e.projectName === p.name && estimateKind(e) === 'Заказчик' && !isArchivedEstimate(e) && !isGlobalEstimateTemplate(e));
    const canAdjustProjectBudget = Boolean(
      companyContext
      && !companyContext.loading
      && companyContext.mode === 'company'
      && companyContext.selectedCompany
      && canManageEstimateForContext(user, companyContext)
    );
    return (
      <EstimateReconciliationsPanel
        project={p}
        reconciliations={recs}
        projectEstimates={projectEstimates}
        estimatePackage={estimatePackage}
        estimateTotal={estimateTotal}
        canApprove={canManageEstimateForContext(user, companyContext)}
        canAdjustBudget={canAdjustProjectBudget}
        onApprove={approveEstimateReconciliation}
        onApproveBudgetAdjustment={approveProjectBudgetAdjustment}
        onBudgetAdjustmentApplied={onBudgetAdjustmentApplied}
        onCreate={createEstimateReconciliation}
        onLoadBudgetAdjustmentHistory={loadProjectBudgetAdjustments}
        onLoadBudgetAdjustmentPreview={loadBudgetAdjustmentPreview}
        onOpenPreview={openEstimateReconciliationPreview}
        onOpenProjectSummary={openProjectEstimateDiffSummary}
      />
    );
  };

  const getProjectWorkPackageOptions = (projectName = '') => {
    const project = (projects || []).find(p => p.name === projectName);
    const activePackages = project
      ? activeEstimatesForProject(project, 'Заказчик').flatMap(estimate => {
        const headerPackage = estimatePackage(estimate);
        const rowPackages = estimateSectionsOf(estimate).flatMap(section => [
          section?.workPackage,
          ...(section?.items || []).map(item => item?.workPackage || item?.work_package),
        ]).map(value => String(value || '').trim()).filter(Boolean);
        return [headerPackage, ...rowPackages];
      }).filter(Boolean)
      : [];
    const fallback = ESTIMATE_PACKAGES.filter(Boolean);
    return [...new Set((activePackages.length ? activePackages : fallback).filter(Boolean))];
  };

  const getProjectEstimateWorkOptions = (projectName = '', workPackage = '') => {
    const project = (projects || []).find(p => p.name === projectName);
    if (!project) return [];
    const packageFilter = String(workPackage || '').trim();
    const seen = new Set();
    const out = [];
    activeEstimatesForProject(project, 'Заказчик')
      .forEach(est => {
        const headerPackage = estimatePackage(est);
        estimateSectionsOf(est).forEach((section, sectionIdx) => {
          const sectionName = section?.name || '';
          const sectionPackage = String(section?.workPackage || section?.work_package || headerPackage || '').trim() || headerPackage;
          (section?.items || []).forEach((item, itemIdx) => {
            if (normalizeEstimateItemType(item, sectionName) !== 'work') return;
            const pkg = String(item?.workPackage || item?.work_package || sectionPackage || headerPackage || '').trim() || headerPackage;
            if (packageFilter && pkg !== packageFilter) return;
            const key = item.workKey || estimateWorkKeyForItem(item, sectionName, itemIdx);
            const value = [est.id, sectionIdx, itemIdx, key].join(':');
            if (seen.has(value)) return;
            seen.add(value);
            out.push({
              value,
              estimateId: est.id,
              estimateName: est.name,
              estimateItemKey: key,
              parentWorkKey: key,
              parentWorkName: item.workName || item.name || '',
              parentWorkSourceCode: item.workSourceCode || item.sourceCode || item.obosn || '',
              sectionName,
              workPackage: pkg,
              label: (item.workName || item.name || '').slice(0, 140),
            });
          });
        });
      });
    return out;
  };

  const projectMeasurementBasisTotals = (projectName) => projectMeasurementBasisTotalsFor(projectName, {
    rooms,
    roomWindows,
    roomDoors,
  });

  const estimateMeasurementComparisonSummary = (project) => estimateMeasurementComparisonSummaryFor(project, {
    totals: projectMeasurementBasisTotals(project?.name || ''),
    activeEstimates: project ? activeEstimatesForProject(project, 'Заказчик') : [],
  });

  const buildEstimateMeasurementComparisonContent = (project) => buildEstimateMeasurementComparisonDocContent(
    project,
    estimateMeasurementComparisonSummary(project),
    projectMeasurementBasisTotals(project?.name || ''),
    { generatedBy: user?.name || '' },
  );

  const renderEstimateMeasurementComparisonPanel = (project) => {
    return (
      <EstimateMeasurementComparisonPanel
        showPrices={!['прораб','стройконтроль','технадзор'].includes(companyContext?.selectedCompany?.role || user?.role)}
        project={project}
        summary={estimateMeasurementComparisonSummary(project)}
        totals={projectMeasurementBasisTotals(project?.name || '')}
        estimateChangeForComparisonRow={estimateChangeForComparisonRow}
        onCreateEstimateChange={createEstimateChangeFromComparisonRow}
        onOpenChangesTab={() => activeTabActions.openEstimateChanges()}
        onPrint={() => showPreview(buildEstimateMeasurementComparisonContent(project), 'Смета ↔ обмеры — ' + project.name)}
      />
    );
  };

  const projectPlanDone = p => {
    const active = activeEstimatesForProject(p,'Заказчик');
    const summary = confirmedProgress(p,active,workJournal||[]);
    const fallback = projectPlanDoneFor(active);
    return {...fallback,plan:summary.plan ?? fallback.plan,done:summary.done ?? 0,percent:summary.percent,source:summary.source};
  };

  const workJournalEstimateSummary = (project) => workJournalEstimateSummaryFor(project, {
    activeEstimates: project ? activeEstimatesForProject(project, 'Заказчик') : [],
    workJournal,
    planDone: projectPlanDone(project || {}),
  });

  const showEstimateAmounts = !['прораб','стройконтроль','технадзор'].includes(companyContext?.selectedCompany?.role || user?.role);
  const buildWorkJournalEstimateReconciliationContent = (project) => buildWorkJournalEstimateReconciliationDocContent(
    project,
    workJournalEstimateSummary(project),
    { generatedBy: user?.name || '', statusMeta: workJournalEstimateStatusMeta, showEstimateAmounts },
  );

  const renderWorkJournalEstimateReconciliationPanel = (project) => {
    return (
      <WorkJournalEstimateReconciliationPanel
        showEstimateAmounts={showEstimateAmounts}
        project={project}
        summary={workJournalEstimateSummary(project)}
        onPrint={() => showPreview(buildWorkJournalEstimateReconciliationContent(project), 'Сверка ЖПР ↔ смета — ' + project.name)}
      />
    );
  };

  const ks2ItemsFromEstimate = (p) => ks2ItemsFromActiveEstimates({
    project: p,
    activeEstimates: activeEstimatesForProject(p, 'Заказчик'),
    workJournal,
  });

  const customerActiveEstimates = (p) => visibleEstimatesForCurrentUser(estimatesList || [])
    .filter(e => (
      sameStoredProjectOwner(p, e)
      && estimateKind(e) === 'Заказчик'
      && e.status === 'Активная'
      && !isArchivedEstimate(e)
    ));
  const customerActiveEstimateCount = p => customerActiveEstimates(p).length;
  // Manual selection has an explicit estimate ID. Automatic totals still
  // reject competing active versions of the same package.
  const estimateItemOptionsForProject = p => estimateItemOptionsFromActiveEstimates(customerActiveEstimates(p));
  const includableEstimateChanges = (projectName) => includableEstimateChangesForProject(projectName, unexpectedWorksList);
  const estimateChangesForNewEstimate = (project, est) => estimateChangesForNewEstimateFromList({
    project,
    estimate: est,
    unexpectedWorksList,
    activeCustomerEstimates: project ? activeEstimatesForProject(project, 'Заказчик') : [],
  });
  const estimateChangeRowsForDocs = (projectName, kind) => estimateChangeRowsForDocsFromList(projectName, kind, unexpectedWorksList);

  return {
    activeEstimatesForProject,
    buildEstimateMeasurementComparisonContent,
    buildWorkJournalEstimateReconciliationContent,
    estimateChangeRowsForDocs,
    estimateChangesForNewEstimate,
    customerActiveEstimateCount,
    estimateItemOptionsForProject,
    estimateMeasurementComparisonSummary,
    getProjectEstimateWorkOptions,
    getProjectWorkPackageOptions,
    includableEstimateChanges,
    ks2ItemsFromEstimate,
    projectMeasurementBasisTotals,
    projectPlanDone,
    renderEstimateMeasurementComparisonPanel,
    renderEstimateReconciliationsPanel,
    renderWorkJournalEstimateReconciliationPanel,
    workJournalEstimateSummary,
  };
}
