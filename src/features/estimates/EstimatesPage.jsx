import { applyConfirmedEstimateStatuses } from './estimateSaveClient';
import EstimateSaveNotice from '../../components/EstimateSaveNotice';
import React from 'react';
import {estimateProjectScope, estimateRegisterScope} from './estimateProjectScope';
import { canActivateEstimateForContext, canManageEstimateForContext, canSeeEstimateContractMoney, canSeeEstimateInternalMoney, estimateRoleForContext } from './estimateAccess';
import EstimateExecutionPricingPanel from '../../components/EstimateExecutionPricingPanel';
import { estimateInternalTotal } from '../../utils/estimateUtils';
import { buildLocalEstimateDraft, localEstimateSource, LOCAL_ESTIMATE_DRAFT_TITLE } from './localEstimateDraft';

export default function EstimatesPage({ ctx }) {
  const [importPreview, setImportPreview] = React.useState(null);
  const {
    acceptMaterialNormSuggestion, acceptMaterialNormSuggestionAsOverride, activeEstimateFromList, activeMaterialNormSuggestions, addEstimateMaterialFromCoverage, allBrigadeItems, API,
    autoReconcileEstimateChanges, badge, brigadeContracts, btnB, btnG, btnGr, btnO, btnR,
    btnState, buildEstimateMaterialSummary, buildEstimateWorkSummary, buildMaterialNormCoverageContent, C, canCreateSupplyRequestFromNorm, canEditMaterialNorms, card,
    createBatchSupplyRequestFromNormCoverage, createEstimateFromNormSuggestions, createEstimateReconciliation, createMaterialNormCoverageTask, createSupplyRequestFromNormCoverage, createTaskFromMaterialNormSuggestion, deleteEstimateRemote, disableMaterialNorm,
    editingMaterialNormId, editMaterialNorm, enrichEstimateMeasurementBasis, ESTIMATE_PACKAGES, EstimateAddSectionForm, EstimateCreateActions, EstimateCreateFormFields, estimateDiffBaseFor,
    estimateDisplayVersion, EstimateDuplicateWorkSummaryPanel, estimateGroupKey, EstimateImportValidationBanner, EstimateImportView, estimateIssueDomId, estimateIssueFocusKey,
    estimateItemTotal, estimateKind, estimateNormCoverageRows, estimatePackage, estimateProjectFilter, estimateQualityRows, estimateSearch, EstimateSearchResults,
    EstimateSectionsEditor, EstimateSelectedToolbar, estimatesList, EstimatesListToolbar, EstimatesListView, estimatesPage, estimatesTab, EstimatesTabsNav,
    estimateStatusView, estimateTotal, EstimateTotalCard, estimateTypeIcon, estimateUpdatedTs, estimateVersionChain, exportToExcel,
    fmtMeasure, generateMaterialNormSuggestions, handleDetectEstimateHiddenWorks, handleEstimateAiAnalysis, handleEstimateImportFile, saveImportedEstimate, handleExportSelectedEstimate, handleNormalizeSelectedEstimateImport,
    handleOpenSelectedEstimateHistory, handleOpenWorkAssignment, handlePreviewSelectedEstimate, handleShowSelectedEstimateDiff, handleToggleSelectedEstimateTemplate, importValidating,
    importValidationWarnings, inp, isArchivedEstimate, isGlobalEstimateTemplate, isMobile, jumpToEstimateIssue,
    loadAll, loadMaterialNormsPage, markEstimateWorkNoMaterialFromCoverage, materialNormCanCreateSupply, materialNormCoverageComment, materialNormCoverageDisplayRows, materialNormCoverageExportRows, materialNormCoverageMeta,
    materialNormCoverageProject, MaterialNormCoverageSection, MaterialNormFormPanel, materialNormNotice, MaterialNormNotice, materialNormOverrides, MaterialNormOverridesPanel, materialNormPreviewSuggestions,
    materialNormRuleForCalc, materialNorms, materialNormSearch, MaterialNormsHeader, MaterialNormsListPanel, materialNormsPage, materialNormSuggestionLoading, MaterialNormSuggestionsPanel,
    materialNormSupplyRequestExists, materialTitleForNormRule, mobileExpandedRenderLists, newEstimate, newEstimateItem, newEstimateSection, newMaterialNorm, nextEstimateVersionFor,
    openEstimateDetail, openEstimateDiffPreview, persistEstimate, projects, queueEstimateDiffReviewTask, queueEstimateNormReviewTask, queueEstimateQualityReviewTask, readApiResult, refreshData,
    estimateSaveState, hasUnsavedEstimateChanges,
    rejectMaterialNormSuggestion, resetMaterialNormForm, sameEstimateGroup, saveMaterialNorm, saveMaterialNormOverrideFromCoverage, selectedEstimate, setActivePage,
    setEstimateProjectFilter, setEstimateSearch, setEstimatesList, setEstimatesTab, setEstimateStatusRemote, setGenerateForm, setImportValidationWarnings,
    setMaterialNormCoverageProject, setMaterialNormNotice, setMaterialNormPreviewSuggestions, setMaterialNormSearch, setMobileExpandedRenderLists, setNewEstimate, setNewEstimateItem, setNewEstimateSection,
    setNewMaterialNorm, setSelectedEstimate, setShowArchivedEstimates, setShowEstimateIssuesOnly, setShowEstimateWorkSummary, setShowForm, setShowGenerateEstimate, showArchivedEstimates,
    companyContext, showEstimateIssuesOnly, showEstimateWorkSummary, showForm, showPreview, user, visibleActiveProjects, visibleEstimatesForCurrentUser, WORK_MATERIAL_NORM_RULES,
    WorkAssignmentStatusPanel, executionPriceFillPercent, setExecutionPriceFillPercent, fillSelectedEstimateExecutionPrices, selectedEstimateExecutionPriceStats,
  } = ctx;
  const effectiveUserRole = estimateRoleForContext(user, companyContext);
  const progressOnly = ['прораб', 'главный_инженер'].includes(effectiveUserRole);
  const showContractMoney = canSeeEstimateContractMoney(effectiveUserRole);
  const showInternalMoney = canSeeEstimateInternalMoney(effectiveUserRole);
  const visibleIssues = estimate => effectiveUserRole === 'прораб'
    ? estimateQualityRows(estimate).filter(issue => issue.status !== 'Нулевая сумма работы')
    : estimateQualityRows(estimate);
  const isLeadershipUser = canManageEstimateForContext(user, companyContext);
  const canActivateEstimate = canActivateEstimateForContext(user, companyContext);
  const currentTab = canActivateEstimate ? estimatesTab : 'list';
  const scope = React.useMemo(() => estimateProjectScope(projects), [projects]);
  const draftClosed = scope.isClosed(newEstimate);
  const draft = draftClosed ? {...newEstimate,projectId:'',projectName:''} : newEstimate;
  const importScope = JSON.stringify([user?.id, companyContext?.selectedCompanyId, currentTab, draft]);
  const importEpoch = React.useRef(null);
  const savingImport = React.useRef(false);
  const [importSaving,setImportSaving] = React.useState(false);
  React.useLayoutEffect(()=>{
    setImportPreview(null);
    return ()=>{ importEpoch.current = null; };
  },[importScope]);
  const resetPreview = () => { importEpoch.current = {}; setImportPreview(null); };
  const previewClosed = scope.isClosed(importPreview?.est);
  const archivedSelection = scope.isClosed(selectedEstimate);
  const canPrintLocalEstimate = Boolean(localEstimateSource(selectedEstimate, projects, companyContext));
  const localEstimateBusy = hasUnsavedEstimateChanges
    || (estimateSaveState && !['idle', 'saved'].includes(estimateSaveState.status));
  const previewLocalEstimate = () => {
    if (localEstimateBusy) return;
    const content = buildLocalEstimateDraft({estimate:selectedEstimate, projects, companyContext});
    if (content) showPreview(content, LOCAL_ESTIMATE_DRAFT_TITLE);
  };
  const visibleEstimateList = currentTab === 'list'
    ? (visibleEstimatesForCurrentUser(estimatesList) || []).filter(e => !scope.isClosed(e))
    : [];
  const register = React.useMemo(() => estimateRegisterScope(projects, scope), [projects,scope]);
  const selectedProjectOption = register.resolve(estimateProjectFilter);
  const returnProjectOption = selectedEstimate && !archivedSelection
    ? register.options.find(option => scope.belongsTo(selectedEstimate,option.project))
    : selectedProjectOption;
  const currentFilter = selectedProjectOption?.value || '';
  const filteredEstimateList = selectedProjectOption
    ? visibleEstimateList.filter(e=>scope.belongsTo(e,selectedProjectOption.project))
    : visibleEstimateList;
  const searchRows = showArchivedEstimates || !isArchivedEstimate ? filteredEstimateList
    : filteredEstimateList.filter(e=>!isArchivedEstimate(e));
  const clearFilter = currentTab==='list' && Boolean(estimateProjectFilter) && !currentFilter
    && !estimatesPage?.loading;
  React.useEffect(() => {
    if (clearFilter) setEstimateProjectFilter?.('');
  }, [clearFilter,setEstimateProjectFilter]);

  return (
<div>
            <EstimatesTabsNav
              estimatesTab={currentTab}
              canCreate={canActivateEstimate}
              setEstimatesTab={setEstimatesTab}
              setActivePage={setActivePage}
              btnO={btnO}
              btnG={btnG}
            />

            {currentTab==='list'&&(<div>
              {returnProjectOption && typeof ctx.navigateTo === 'function' && typeof ctx.setExpandedProject === 'function'
                && typeof ctx.setActiveProjectTab === 'function' && (
                <button type="button" style={{...btnG,marginBottom:12}} onClick={() => {
                  ctx.navigateTo('projects');
                  ctx.setListSearch?.('');
                  ctx.setExpandedProject(returnProjectOption.project.id ?? returnProjectOption.project.projectId);
                  ctx.setActiveProjectTab('Смета');
                }}>К объекту: {returnProjectOption.label}</button>
              )}
              <EstimatesListToolbar
                canCreate={canActivateEstimate}
                C={C}
                btnB={btnB}
                btnO={btnO}
                inp={inp}
                showForm={showForm}
                setShowForm={setShowForm}
                setGenerateForm={setGenerateForm}
                setShowGenerateEstimate={setShowGenerateEstimate}
                estimateSearch={estimateSearch}
                setEstimateSearch={setEstimateSearch}
                projectOptions={register.options}
                projectFilter={currentFilter}
                projectFilterDisabled={Boolean(selectedEstimate && !archivedSelection)}
                setProjectFilter={setEstimateProjectFilter}
                showLeadership={isLeadershipUser}
                canActivate={canActivateEstimate}
              />
              <EstimateSearchResults
                C={C}
                card={card}
                btnG={btnG}
                estimateSearch={estimateSearch}
                estimatesList={searchRows}
                setEstimateSearch={setEstimateSearch}
                setSelectedEstimate={openEstimateDetail}
                fmtMeasure={fmtMeasure}
                estimateItemTotal={estimateItemTotal}
              />
              {canActivateEstimate&&showForm&&(<div style={{...card,padding:'20px',marginBottom:'16px'}}>
                <EstimateCreateFormFields
                  inp={inp}
                  projects={scope.currentProjects}
                  newEstimate={draft}
                  setNewEstimate={setNewEstimate}
                  nextEstimateVersionFor={nextEstimateVersionFor}
                  estimatePackages={ESTIMATE_PACKAGES}
                  templates={estimatesList.filter(isGlobalEstimateTemplate)}
                  canActivate={canActivateEstimate}
                />
                <EstimateCreateActions btnO={btnO} btnG={btnG} onCreate={async()=>{
                  if (draftClosed) {window.alert('Объект закрыт. Выберите действующий объект.'); return;}
                  if(!newEstimate.name) return;
                  let sections=[];
                  if(newEstimate.templateId){
                    const tmpl=estimatesList.find(e=>String(e.id)===String(newEstimate.templateId));
                    if(tmpl) sections=enrichEstimateMeasurementBasis((tmpl.sections||[]).map(s=>({...s,id:Date.now()+Math.random(),items:(s.items||[]).map(i=>({...i,id:Date.now()+Math.random()}))})));
                  }
                  const estimateStatus=canActivateEstimate?(newEstimate.status||'Активная'):'Черновик';
                  const estimatePayload={...newEstimate,status:estimateStatus,sections};
                  const est=await readApiResult(await fetch(API+'/estimates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(estimatePayload)}));
                  const newEst={...newEstimate,id:est.id,revision:est.revision,sections,smetaType:newEstimate.smetaType||'Заказчик',workPackage:newEstimate.workPackage||'Основная',status:estimateStatus};
                  const diffBase=activeEstimateFromList((estimatesList||[]).filter(e=>newEst.status==='Активная'&&!isGlobalEstimateTemplate(e)&&sameEstimateGroup(e,newEst)&&e.status==='Активная'));
	                  let nextEstimates;
                  setEstimatesList(previous => {
                    nextEstimates=[...applyConfirmedEstimateStatuses(previous, estimatesList, est.affectedEstimates),newEst];
                    return nextEstimates;
                  });
                  setSelectedEstimate(newEst);
                  setShowForm(false);
                  setNewEstimate({projectId:'',projectName:'',name:'',version:'1.0',smetaType:'Заказчик',workPackage:'Основная',status:'Активная',templateId:''});
                  if(diffBase) {
                    await queueEstimateDiffReviewTask(diffBase,newEst,'Смета создана');
                    await autoReconcileEstimateChanges(diffBase,newEst,'Смета создана');
                    await createEstimateReconciliation(diffBase,newEst,{silent:true});
                  }
                  await queueEstimateQualityReviewTask(newEst, 'Смета создана');
                  await queueEstimateNormReviewTask(newEst, 'Смета создана', nextEstimates);
                }} onCancel={()=>setShowForm(false)} />
              </div>)}
              {selectedEstimate && !archivedSelection ? (<div>
                <EstimateSaveNotice state={estimateSaveState} />
                <EstimateImportValidationBanner role={effectiveUserRole}
                  C={C}
                  card={card}
                  importValidating={importValidating}
                  importValidationWarnings={importValidationWarnings}
                  setImportValidationWarnings={setImportValidationWarnings}
                  estimateIssues={visibleIssues(selectedEstimate)}
                  onJumpToIssue={jumpToEstimateIssue}
                />
                <EstimateSelectedToolbar
                  C={C}
                  badge={badge}
                  btnB={btnB}
                  btnG={btnG}
                  btnGr={btnGr}
                  btnO={btnO}
                  estimateKind={estimateKind}
                  estimatePackage={estimatePackage}
                  estimateStatusView={estimateStatusView}
                  estimateTypeIcon={estimateTypeIcon}
                  estimatesList={visibleEstimateList}
                  hasDiff={Boolean(estimateDiffBaseFor(selectedEstimate))}
                  issueCount={visibleIssues(selectedEstimate).length}
                  onAiAnalysis={handleEstimateAiAnalysis}
                  onBack={()=>setSelectedEstimate(null)}
                  onDetectHiddenWorks={handleDetectEstimateHiddenWorks}
                  onExport={handleExportSelectedEstimate}
                  onHistory={handleOpenSelectedEstimateHistory}
                  onNormalize={handleNormalizeSelectedEstimateImport}
                  onOpenWorkAssignment={handleOpenWorkAssignment}
                  onCreateReconciliation={()=>{const base=estimateDiffBaseFor(selectedEstimate);if(base)createEstimateReconciliation(base,selectedEstimate);}}
                  onPreview={handlePreviewSelectedEstimate}
                  onPreviewLocalEstimate={canPrintLocalEstimate ? previewLocalEstimate : undefined}
                  localEstimateBusy={Boolean(localEstimateBusy)}
                  onShowDiff={handleShowSelectedEstimateDiff}
                  onToggleIssuesOnly={()=>visibleIssues(selectedEstimate).length&&setShowEstimateIssuesOnly(v=>!v)}
                  onToggleTemplate={handleToggleSelectedEstimateTemplate}
                  sameEstimateGroup={sameEstimateGroup}
                  selectedEstimate={selectedEstimate}
                  setEstimateStatusRemote={setEstimateStatusRemote}
                  showLeadership={isLeadershipUser}
                  canActivate={canActivateEstimate}
	                  showEstimateIssuesOnly={showEstimateIssuesOnly}
	                />
                <WorkAssignmentStatusPanel
                  selectedEstimate={selectedEstimate}
                  brigadeContracts={brigadeContracts}
                  brigadeContractItems={allBrigadeItems}
                  API={API}
                  loadAll={loadAll}
                  C={C}
                  card={card}
                  btnG={btnG}
                  btnR={btnR}
                  isMobile={isMobile}
                  showLeadership={isLeadershipUser}
                />
                <EstimateDuplicateWorkSummaryPanel
                  selectedEstimate={selectedEstimate}
                  userRole={effectiveUserRole}
                  isMobile={isMobile}
                  showEstimateWorkSummary={showEstimateWorkSummary}
                  setShowEstimateWorkSummary={setShowEstimateWorkSummary}
                  setShowEstimateIssuesOnly={setShowEstimateIssuesOnly}
                  setMobileExpandedRenderLists={setMobileExpandedRenderLists}
                  buildEstimateMaterialSummary={buildEstimateMaterialSummary}
                  buildEstimateWorkSummary={buildEstimateWorkSummary}
                  estimateIssueDomId={estimateIssueDomId}
                />
	                {!progressOnly && <EstimateAddSectionForm
	                  card={card}
	                  inp={inp}
                  btnO={btnO}
                  newEstimateSection={newEstimateSection}
                  setNewEstimateSection={setNewEstimateSection}
                  onAdd={()=>{if(!newEstimateSection.name) return;const section={id:Date.now(),name:newEstimateSection.name,items:[]};const updated={...selectedEstimate,sections:[...(selectedEstimate.sections||[]),section]};setSelectedEstimate(updated);setEstimatesList(prev=>prev.map(e=>e.id===updated.id?updated:e));setNewEstimateSection({name:''});}}
                />}
                {showInternalMoney && !progressOnly && EstimateExecutionPricingPanel && (
                  <EstimateExecutionPricingPanel
                    priceStats={typeof selectedEstimateExecutionPriceStats === 'function' ? selectedEstimateExecutionPriceStats() : {workRows: 0, pricedRows: 0, emptyRows: 0}}
                    executionPriceFillPercent={executionPriceFillPercent}
                    setExecutionPriceFillPercent={setExecutionPriceFillPercent}
                    fillSelectedEstimateExecutionPrices={fillSelectedEstimateExecutionPrices}
                    isMobile={isMobile}
                  />
                )}
                <EstimateSectionsEditor
                  userRole={effectiveUserRole}
                  selectedEstimate={selectedEstimate}
                  showEstimateIssuesOnly={showEstimateIssuesOnly}
                  mobileExpandedRenderLists={mobileExpandedRenderLists}
                  setMobileExpandedRenderLists={setMobileExpandedRenderLists}
                  isMobile={isMobile}
                  estimateQualityRows={visibleIssues}
                  setSelectedEstimate={setSelectedEstimate}
                  setEstimatesList={setEstimatesList}
                  persistEstimate={persistEstimate}
                  canDeleteEstimateRows={!progressOnly}
                  progressOnly={progressOnly}
                  newEstimateItem={newEstimateItem}
                  setNewEstimateItem={setNewEstimateItem}
                  estimateIssueFocusKey={estimateIssueFocusKey}
                />
                {showContractMoney && <EstimateTotalCard C={C} card={card} total={(selectedEstimate.sections||[]).flatMap(s=>s.items||[]).reduce((sum,i)=>sum+estimateItemTotal(i),0)} internalTotal={showInternalMoney ? estimateInternalTotal(selectedEstimate) : undefined} />}
              </div>):(<div>
                <EstimatesListView
                  hideMoney={!showContractMoney}
                  C={C}
                  card={card}
                  badge={badge}
                  btnB={btnB}
                  btnG={btnG}
                  btnGr={btnGr}
                  btnO={btnO}
                  btnR={btnR}
                  estimatesList={filteredEstimateList}
                  estimatesPage={estimatesPage}
                  onRetryEstimates={() => refreshData('estimates')}
                  projectFilter={currentFilter}
                  showArchivedEstimates={showArchivedEstimates}
                  setShowArchivedEstimates={setShowArchivedEstimates}
                  setSelectedEstimate={openEstimateDetail}
                  isGlobalEstimateTemplate={isGlobalEstimateTemplate}
                  isArchivedEstimate={isArchivedEstimate}
                  estimateGroupKey={estimateGroupKey}
                  projectGroupForEstimate={register.group}
                  activeEstimateFromList={activeEstimateFromList}
                  estimateUpdatedTs={estimateUpdatedTs}
                  estimateTypeIcon={estimateTypeIcon}
                  estimateKind={estimateKind}
                  estimatePackage={estimatePackage}
                  estimateTotal={estimateTotal}
                  estimateStatusView={estimateStatusView}
                  estimateDisplayVersion={estimateDisplayVersion}
                  estimateVersionChain={estimateVersionChain}
                  setEstimateStatusRemote={setEstimateStatusRemote}
                  deleteEstimateRemote={deleteEstimateRemote}
                  openEstimateDiffPreview={openEstimateDiffPreview}
                  onCreateReconciliation={createEstimateReconciliation}
                  isLeadership={isLeadershipUser}
                  canActivate={canActivateEstimate}
                  canHardDeleteEstimate={effectiveUserRole === 'директор'}
                />
              </div>)}
            </div>)}

            {currentTab==='import'&&(
              <EstimateImportView
                key={JSON.stringify([user?.id,companyContext?.selectedCompanyId])}
                saving={importSaving}
                showMoney={showContractMoney}
                API={API}
                companyId={companyContext?.selectedCompanyId}
                C={C}
                card={card}
                inp={inp}
                projects={scope.currentProjects}
                newEstimate={draft}
                setNewEstimate={setNewEstimate}
                nextEstimateVersionFor={nextEstimateVersionFor}
                estimatePackages={ESTIMATE_PACKAGES}
                canActivate={canActivateEstimate}
                onFileChange={async (event) => {
                  if (draftClosed || savingImport.current) return;
                  resetPreview();
                  const epoch = importEpoch.current;
                  const draft = await handleEstimateImportFile({...event, previewOnly: true, target: event.target});
                  if (draft?.est && epoch===importEpoch.current) setImportPreview(draft);
                }}
                importPreview={previewClosed ? null : importPreview}
                onConfirmImport={async () => {
                  if (!importPreview || previewClosed || draftClosed || savingImport.current) return;
                  savingImport.current = true;
                  setImportSaving(true);
                  try {
                    if (await saveImportedEstimate(importPreview) !== false) resetPreview();
                  } finally {
                    savingImport.current = false;
                    setImportSaving(false);
                  }
                }}
                onCancelImport={resetPreview}
                importValidating={importValidating}
              />
            )}

            {currentTab==='norms'&&(<div>
              <MaterialNormsHeader
                C={C}
                badge={badge}
                btnG={btnG}
                btnO={btnO}
                btnState={btnState}
                materialNorms={materialNorms}
                materialNormOverrides={materialNormOverrides}
                materialNormPreviewSuggestions={materialNormPreviewSuggestions}
                setMaterialNormPreviewSuggestions={setMaterialNormPreviewSuggestions}
                materialNormSuggestionLoading={materialNormSuggestionLoading}
                canEditMaterialNorms={canEditMaterialNorms}
                generateMaterialNormSuggestions={generateMaterialNormSuggestions}
                activeSuggestionCount={activeMaterialNormSuggestions().length}
                fallbackNormsCount={WORK_MATERIAL_NORM_RULES.length}
              />
              <MaterialNormNotice
                C={C}
                card={card}
                btnG={btnG}
                materialNormNotice={materialNormNotice}
                setMaterialNormNotice={setMaterialNormNotice}
              />
              <MaterialNormCoverageSection
	                C={C}
	                badge={badge}
	                btnB={btnB}
                btnG={btnG}
                btnGr={btnGr}
                btnO={btnO}
                btnState={btnState}
	                card={card}
	                inp={inp}
	                isMobile={isMobile}
                  projects={scope.currentProjects}
                  materialNormCoverageProject={materialNormCoverageProject}
	                setMaterialNormCoverageProject={setMaterialNormCoverageProject}
                  visibleActiveProjects={visibleActiveProjects}
                  estimateNormCoverageRows={estimateNormCoverageRows}
                  materialNormCoverageDisplayRows={materialNormCoverageDisplayRows}
                  mobileExpandedRenderLists={mobileExpandedRenderLists}
	                setMobileExpandedRenderLists={setMobileExpandedRenderLists}
	                canEditMaterialNorms={canEditMaterialNorms}
                canCreateSupplyRequestFromNorm={canCreateSupplyRequestFromNorm}
                materialNormCanCreateSupply={materialNormCanCreateSupply}
                materialNormSupplyRequestExists={materialNormSupplyRequestExists}
                materialNormCoverageMeta={materialNormCoverageMeta}
                materialNormCoverageComment={materialNormCoverageComment}
                fmtMeasure={fmtMeasure}
                buildMaterialNormCoverageContent={buildMaterialNormCoverageContent}
                showPreview={showPreview}
                exportToExcel={exportToExcel}
                materialNormCoverageExportRows={materialNormCoverageExportRows}
                createBatchSupplyRequestFromNormCoverage={createBatchSupplyRequestFromNormCoverage}
                createSupplyRequestFromNormCoverage={createSupplyRequestFromNormCoverage}
	                addEstimateMaterialFromCoverage={addEstimateMaterialFromCoverage}
	                markEstimateWorkNoMaterialFromCoverage={markEstimateWorkNoMaterialFromCoverage}
	                createMaterialNormCoverageTask={createMaterialNormCoverageTask}
	                saveMaterialNormOverrideFromCoverage={saveMaterialNormOverrideFromCoverage}
	              />
              <MaterialNormSuggestionsPanel
                C={C}
                badge={badge}
                btnB={btnB}
                btnG={btnG}
                btnGr={btnGr}
                btnO={btnO}
                btnR={btnR}
                btnState={btnState}
                card={card}
                inp={inp}
                isMobile={isMobile}
                suggestions={activeMaterialNormSuggestions()}
                materialNormSuggestionLoading={materialNormSuggestionLoading}
                generateMaterialNormSuggestions={generateMaterialNormSuggestions}
                canEditMaterialNorms={canEditMaterialNorms}
                createEstimateFromNormSuggestions={createEstimateFromNormSuggestions}
                acceptMaterialNormSuggestion={acceptMaterialNormSuggestion}
                acceptMaterialNormSuggestionAsOverride={acceptMaterialNormSuggestionAsOverride}
                createTaskFromMaterialNormSuggestion={createTaskFromMaterialNormSuggestion}
                rejectMaterialNormSuggestion={rejectMaterialNormSuggestion}
              />
              <MaterialNormOverridesPanel
                selectedProject={materialNormCoverageProject||visibleActiveProjects(projects||[])[0]?.name||''}
                materialNormOverrides={materialNormOverrides}
                isMobile={isMobile}
              />
              {canEditMaterialNorms()&&(
                <MaterialNormFormPanel
                  editingMaterialNormId={editingMaterialNormId}
                  newMaterialNorm={newMaterialNorm}
                  setNewMaterialNorm={setNewMaterialNorm}
                  saveMaterialNorm={saveMaterialNorm}
                  resetMaterialNormForm={resetMaterialNormForm}
                  isMobile={isMobile}
                />
              )}
              <MaterialNormsListPanel
                materialNormSearch={materialNormSearch}
                setMaterialNormSearch={setMaterialNormSearch}
                materialNorms={materialNorms}
                materialNormsPage={materialNormsPage}
                loadMaterialNormsPage={loadMaterialNormsPage}
                materialNormRuleForCalc={materialNormRuleForCalc}
                materialTitleForNormRule={materialTitleForNormRule}
                canEditMaterialNorms={canEditMaterialNorms}
                editMaterialNorm={editMaterialNorm}
                disableMaterialNorm={disableMaterialNorm}
                isMobile={isMobile}
              />
            </div>)}
          </div>
  );
}
