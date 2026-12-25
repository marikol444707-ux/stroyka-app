import React from 'react';
import { RefreshCw } from 'lucide-react';
import EstimateListEmptyStates from './EstimateListEmptyStates';
import EstimateListSummaryBar from './EstimateListSummaryBar';
import EstimateProjectGroupCard from './EstimateProjectGroupCard';
import EstimateTemplatesList from './EstimateTemplatesList';

export default function EstimatesListView({
  hideMoney = false,
  C,
  card,
  badge,
  btnB,
  btnG,
  btnGr,
  btnO,
  btnR,
  estimatesList,
  estimatesPage,
  onRetryEstimates,
  showArchivedEstimates,
  setShowArchivedEstimates,
  setSelectedEstimate,
  isGlobalEstimateTemplate,
  isArchivedEstimate,
  estimateGroupKey,
  projectGroupForEstimate,
  activeEstimateFromList,
  estimateUpdatedTs,
  estimateTypeIcon,
  estimateKind,
  estimatePackage,
  estimateTotal,
  estimateStatusView,
  estimateDisplayVersion,
  estimateVersionChain,
  setEstimateStatusRemote,
  deleteEstimateRemote,
  openEstimateDiffPreview,
  onCreateReconciliation,
  isLeadership,
  canActivate,
  canHardDeleteEstimate,
}) {
  const [openProjects, setOpenProjects] = React.useState({});
  const normal = (estimatesList || []).filter(e => !isGlobalEstimateTemplate(e) || e.status === 'Активная');
  const templates = (estimatesList || []).filter(e => isGlobalEstimateTemplate(e) && e.status !== 'Активная');
  const groups = {};
  const displayProject = e => projectGroupForEstimate?.(e) || {
    key:e?.projectName || 'Без объекта', label:e?.projectName || 'Без объекта',
  };
  const projectLabels = new Map();

  normal.forEach(e => {
    if (!showArchivedEstimates && isArchivedEstimate(e)) return;
    const project = displayProject(e);
    const key = JSON.stringify([project.key,estimateGroupKey(e)]);
    if (!groups[key]) groups[key] = [];
    groups[key].push(e);
  });

  const grouped = Object.entries(groups).sort((a, b) => {
    const aa = activeEstimateFromList(a[1]);
    const bb = activeEstimateFromList(b[1]);
    return (estimateUpdatedTs(bb) || Number(bb?.id || 0)) - (estimateUpdatedTs(aa) || Number(aa?.id || 0));
  });

  const projectGroups = {};
  grouped.forEach(([key, items]) => {
    const active = activeEstimateFromList(items);
    const project = displayProject(active || items[0]);
    projectLabels.set(project.key,project.label);
    if (!projectGroups[project.key]) projectGroups[project.key] = [];
    projectGroups[project.key].push([key, items]);
  });

  const groupedByProject = Object.entries(projectGroups).sort((a, b) => {
    const aa = a[1].map(([, items]) => activeEstimateFromList(items)).filter(Boolean);
    const bb = b[1].map(([, items]) => activeEstimateFromList(items)).filter(Boolean);
    const at = Math.max(0, ...aa.map(e => estimateUpdatedTs(e) || Number(e.id || 0)));
    const bt = Math.max(0, ...bb.map(e => estimateUpdatedTs(e) || Number(e.id || 0)));
    return bt - at || a[0].localeCompare(b[0], 'ru');
  });
  const isProjectOpen = (projectName) => Boolean(openProjects[projectName]);
  const toggleProjectOpen = (projectName) => setOpenProjects(prev => ({ ...prev, [projectName]: !prev[projectName] }));
  const hasEstimateRows = normal.length > 0 || templates.length > 0;
  const showLoadingState = estimatesPage?.loading && !hasEstimateRows;
  const showErrorState = Boolean(estimatesPage?.error) && !hasEstimateRows;

  return (
    <>
      {showLoadingState && (
        <div style={{...card,padding:'22px',marginBottom:'12px',textAlign:'center',color:C.textMuted}}>
          Загружаем сметы...
        </div>
      )}
      {showErrorState && (
        <div style={{...card,padding:'18px',marginBottom:'12px',borderColor:C.warningBorder,backgroundColor:C.warningLight}}>
          <b style={{color:C.warning,fontSize:'14px'}}>Сметы не загрузились</b>
          <p style={{color:C.textSec,margin:'6px 0 12px',fontSize:'13px'}}>{estimatesPage.error}</p>
          <button onClick={onRetryEstimates} style={{...btnG,padding:'8px 12px'}}>
            <RefreshCw size={14}/>Повторить
          </button>
        </div>
      )}
      <EstimateListSummaryBar
        C={C}
        card={card}
        badge={badge}
        btnG={btnG}
        activeCount={normal.filter(e => e.status === 'Активная').length}
        draftCount={normal.filter(e => (e.status || 'Черновик') === 'Черновик').length}
        archivedCount={normal.filter(isArchivedEstimate).length}
        templatesCount={templates.length}
        showArchivedEstimates={showArchivedEstimates}
        setShowArchivedEstimates={setShowArchivedEstimates}
      />
      {!showLoadingState && !showErrorState && groupedByProject.map(([projectName, projectEstimateGroups]) => (
        <EstimateProjectGroupCard
          hideMoney={hideMoney}
          key={projectName}
          C={C}
          card={card}
          badge={badge}
          btnB={btnB}
          btnG={btnG}
          btnGr={btnGr}
          btnO={btnO}
          btnR={btnR}
          projectName={projectLabels.get(projectName) || projectName}
          groups={projectEstimateGroups}
          isOpen={isProjectOpen(projectName)}
          onToggle={() => toggleProjectOpen(projectName)}
          setSelectedEstimate={setSelectedEstimate}
          estimateTypeIcon={estimateTypeIcon}
          estimateKind={estimateKind}
          estimatePackage={estimatePackage}
          estimateUpdatedTs={estimateUpdatedTs}
          activeEstimateFromList={activeEstimateFromList}
          estimateTotal={estimateTotal}
          estimateStatusView={estimateStatusView}
          estimateDisplayVersion={estimateDisplayVersion}
          estimateVersionChain={estimateVersionChain}
          isArchivedEstimate={isArchivedEstimate}
          setEstimateStatusRemote={setEstimateStatusRemote}
          deleteEstimateRemote={deleteEstimateRemote}
          openEstimateDiffPreview={openEstimateDiffPreview}
          onCreateReconciliation={onCreateReconciliation}
          isLeadership={isLeadership}
          canActivate={canActivate}
          canHardDeleteEstimate={canHardDeleteEstimate}
        />
      ))}
      <EstimateTemplatesList
        C={C}
        card={card}
        templates={templates}
        setSelectedEstimate={setSelectedEstimate}
        estimateKind={estimateKind}
        estimateTotal={estimateTotal}
      />
      <EstimateListEmptyStates
        C={C}
        card={card}
        normalCount={showLoadingState || showErrorState ? 1 : normal.length}
        templatesCount={templates.length}
        groupedCount={showLoadingState || showErrorState ? 1 : groupedByProject.length}
        showArchivedEstimates={showArchivedEstimates}
        setShowArchivedEstimates={setShowArchivedEstimates}
      />
    </>
  );
}
