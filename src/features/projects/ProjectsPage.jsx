import CompanyTraining from '../demo-data/CompanyTraining';
import { canReadProjectFinance } from '../../utils/accessUtils';
import SubmitButton from '../../components/common/SubmitButton';
import { confirmAction } from '../../utils/actionDialogs';
import {formatRub} from '../../utils/formatMoney';
import {displayedProjectBudget} from '../../utils/projectBudgetDisplay';
import {estimateKindLabel} from '../../utils/estimateUtils';
import React from 'react';
import {RecordFocus} from '../navigation/RecordFocus';
import {ProjectListSummary, ProjectListTools, useProjectList} from './DirectorProjectList';
import ProjectCustomerSelect from './ProjectCustomerSelect';
import RestoreProject from './RestoreProject';
import {estimateProjectScope, openProjectEstimateRegister, projectIsClosed} from '../estimates/estimateProjectScope';
import ArchivedEstimateDetails from './ArchivedEstimateDetails';
import { qualityJournalLoadIssue, selectQualityJournalRows } from '../../utils/qualityJournalScope';
import {
  createInspectionOrderForm,
  createWarrantyDefectForm,
} from '../project-operations/projectOperationInitialForms';
import ProjectAiControlTab from './ProjectAiControlTab';
import ProjectChecklistsTab from './ProjectChecklistsTab';
import ProjectChatTab from './ProjectChatTab';
import ProjectEstimateChangesTab from './ProjectEstimateChangesTab';
import ProjectFinanceTab from './ProjectFinanceTab';
import { resolveProjectTab } from '../../components/ProjectTabsNav';
import ProjectJournalsHubTab from './ProjectJournalsHubTab';
import ProjectInspectionOrdersTab from './ProjectInspectionOrdersTab';
import ProjectMaterialsTab from './ProjectMaterialsTab';
import ProjectMaterialInspectionTab from './ProjectMaterialInspectionTab';
import ProjectCableJournalTab from './ProjectCableJournalTab';
import ProjectMeasurementSourcesTab from './ProjectMeasurementSourcesTab';
import ProjectOverviewTab from './ProjectOverviewTab';
import ProjectPrintDocumentCard from './ProjectPrintDocumentCard';
import ProjectRoomsTab from './ProjectRoomsTab';
import ProjectScheduleTab from './ProjectScheduleTab';
import ProjectStagesTab from './ProjectStagesTab';
import ProjectSupervisorActsTab from './ProjectSupervisorActsTab';
import ProjectWeatherTab from './ProjectWeatherTab';
import { canWriteProjectWeather } from '../weather/projectWeather';
import ProjectWarrantyTab from './ProjectWarrantyTab';
import { createProjectForm } from './projectInitialForms';

export default function ProjectsPage({ ctx }) {
  const {
    API, Archive, Bot, C, CHECKLIST_TEMPLATES, Calculator, Check, ChevronDown,
    ChevronUp, DIRECTOR_MAP_FEATURE_ENABLED,
    EXPENSE_CATEGORIES, Eye, FileText, FolderKanban, GitBranch, MapPin,
    Package, Plus, ProjectBrigadeCalculationTab, ProjectCardHeader, ProjectDirectorMapPanel,
    ProjectDocumentsRegistryPanel, ProjectFinancePanel, ProjectHiddenWorksActsPanel, ProjectLaunchPanel, ProjectLettersPanel,
    ProjectPrescriptionsPanel, ProjectSafetyJournalPanel, ProjectScheduleSummaryPanel, ProjectTabsNav, ProjectWorkJournalPanel,
    STAGE_STATUSES, Search, TB_INSTRUCTIONS, TB_TYPES_GOST, Trash2, UNITS,
    X, _normalizeUnit, acceptMaterialAliasTask, accountablePayments,
    activeProjectTab: requestedProjectTab, activeTabGroup, aiFindingsForProject, aiSeverityMeta, aiTasksForProject,
    badge, brigadeCoef, brigadeContractItems, brigadeContracts, brigadePayments, btnB, btnG, btnGr,
    btnO, btnR, buildCableJournalContent, buildHiddenActContent, buildJPRContent, buildMaterialInspectionContent,
    buildTBContent, cableJournal, cableTypeOf,
    card, checklistItems, checklists, companyName, companyRequisites,
    deleteBrigadePayment, deleteStage, doPrint,
    directorMapActionTarget, directorMapContractForProject, editProject, editingItem,
    estimateKind, estimatePackage,
    estimateSearch, estimatesList, expByCategory, expandedProject, fileSrc,
    fmtMeasure, formatSignedRub, generateAiFindingsForProject, getActStatusForJournal, hiddenActs,
    inp, inspectionOrders, isEstimatePricelist, isFinanceRole,
    isCableName, isLeadership, isMobile, isProrab, listSearch, loadChecklistItems, loadProjectChat, loadWorkJournalPage,
    manualExpenses, masterProfiles, matchSearch, materialControlSummaryForProject, materialInspections, materialNameKey,
    materialReconciliationRows, materials, navigateTo,
    newBrigadeContract, newBrigadeItem, newChecklist, newChecklistItem, newInspOrder, newLetter,
    newParticipant, newPrescription, newProject, newProjectDoc, newStage, newTbEntry,
    newWarrantyDefect, normalizeMeasure, openAiTaskAction, openBrigadeContract, openConfirmModal,
    openEstimateDetail, ownExpenses, parseAiTaskPayload, prescriptionsList, pricelists, projectAiSummaries, projectBudgetSpent, projectChatMessage,
    projectChatMessages, projectDocuments, projectEconomy, projectLetters, projectPaymentInAmount, projectPaymentSignedAmount,
    projectPayments, projectPlanDone, projectRealProgress, projectStages, projects, refreshData, renderEstimateChangeReconcileTask,
    renderEstimateReconciliationsPanel, renderMaterialSupplyAction, renderWorkJournalEstimateReconciliationPanel, roleColor,
    saveChecklist, savePrescription, saveProject, saveProjectStage,
    saveTbEntry, selectedBrigadeContract, selectedChecklist, sendProjectChatMessage, setActiveProjectTab, setActiveTabGroup,
    setAddExpenseProject, setBrigadeCoef, setBrigadeContractItems, setBrigadeContracts, setBrigadePayments, setEditingAct,
    setEditingCable, setEditingInspection, setEditingItem, setEditingJournal, setEstimateSearch, setExpandedProject,
    setHiddenActs, setListSearch, setNewAccountable,
    setNewBrigadeContract, setNewBrigadeItem, setNewBrigadePayment, setNewChecklist, setNewChecklistItem, setNewInspOrder, setNewLetter,
    setNewManualExpense, setNewParticipant, setNewPrescription, setNewProject, setNewProjectDoc, setNewStage,
    setNewTbEntry, setNewWarrantyDefect, setProjectAiSummaries, setProjectChatMessage,
    setRejectingEntry, setSelectedBrigadeContract, setSelectedChecklist, setShowAccountableForm, setShowArchive, setShowBalanceDetails,
    setShowBrigadeForm, setShowBrigadePayModal, setShowDocForm, setShowForm, setShowJournalTableModal, setShowLetterForm, setShowPhotoModal,
    setUploadingDoc, setUploadingLetter, setWarrantyEditForm, createAiTask,
    showArchive, showBalanceDetails, showBrigadeForm, showDocForm, showForm, showStatement, showLetterForm,
    showPreview, staff, submitAiTaskReport, supervisorActs, supplierInvoices,
    tbJournal, tbl, tblC, tblH, toNum, toggleChecklistItem, updateAiFinding,
    updateAiTask, updateStage, uploadPhoto, uploadingDoc, uploadingLetter,
    user, users, visibleEstimatesForCurrentUser, visibleProjects, warrantyDefects, warrantyEditForm,
    weatherLog, workJournal, workJournalPage,
  } = ctx;

  const activeProjectTab = resolveProjectTab(requestedProjectTab);
  const journalIssue = (project, kinds) => qualityJournalLoadIssue(ctx.qualityJournalLoadState, project, ctx.companyContext, user, kinds);
  const journalLoadNotice = issue => <div role="alert" style={{ ...card, padding: '16px' }}>
    <p>{issue}</p><p>Печать и диагностика журналов недоступны до полной загрузки.</p>
    <button type="button" style={btnG} onClick={() => ctx.reloadQualityJournals?.()}>Повторить загрузку журналов</button>
  </div>;

  const journalPackage = (row = {}) => String(row.workPackage || row.work_package || '').trim() || 'Основная';
  const journalMaterialKey = (name, unit, workPackage) => [
    materialNameKey ? materialNameKey(name || '') : String(name || '').toLowerCase().trim(),
    _normalizeUnit ? _normalizeUnit(unit || '') : String(unit || '').toLowerCase().trim(),
    String(workPackage || 'Основная').trim() || 'Основная',
  ].join('|');
  const journalNamePackageKey = (name, workPackage) => [
    materialNameKey ? materialNameKey(name || '') : String(name || '').toLowerCase().trim(),
    String(workPackage || 'Основная').trim() || 'Основная',
  ].join('|');
  const projectJournalDiagnostics = (project) => {
    const projectName = project?.name || '';
    const projectStock = (materials || []).filter(m => m.project === projectName && toNum(m.quantity) > 0);
    const inspectionIssue = journalIssue(project, ['inspections']);
    const cableIssue = journalIssue(project, ['cables']);
    const inspections = inspectionIssue ? [] : selectQualityJournalRows(materialInspections, project);
    const inspectionKeys = new Set(inspections.map(mi => journalMaterialKey(mi.materialName, mi.unit, journalPackage(mi))));
    const stockWithoutInspection = projectStock.filter(m => !inspectionKeys.has(journalMaterialKey(m.name, m.unit, journalPackage(m))));
    const cableStock = projectStock.filter(m => isCableName ? isCableName(m.name) : false);
    const cables = cableIssue ? [] : selectQualityJournalRows(cableJournal, project);
    const cableKeys = new Set(cables.map(c => journalNamePackageKey(c.cableBrand, journalPackage(c))));
    const cableWithoutJournal = cableStock.filter(m => !cableKeys.has(journalNamePackageKey(m.name, journalPackage(m))));
    const reconciliationRows = (materialReconciliationRows(project) || []);
    const smetaRows = reconciliationRows.filter(r => (r.supplied || 0) > 0 || (r.stock || 0) > 0 || (r.received || 0) > 0);
    const smetaInPlanRows = smetaRows.filter(r => (r.estimatePlanQty || 0) > 0);
    const smetaOverRows = smetaRows.filter(r => (r.controlPlanQty || 0) > 0 && (r.over || 0) > 0);
    const smetaOutsideRows = smetaRows.filter(r => r.isOutsideEstimate);
    const aliasNeededRows = smetaOutsideRows.filter(r => !(r.aliasIds || []).length);
    return {
      inspectionIssue, cableIssue,
      projectStock,
      inspections,
      stockWithoutInspection,
      cableStock,
      cables,
      cableWithoutJournal,
      smetaRows,
      smetaInPlanRows,
      smetaOverRows,
      smetaOutsideRows,
      aliasNeededRows,
    };
  };
  const [journalDiagnosticMode, setJournalDiagnosticMode] = React.useState('all');
  const currentUser = user || {};
  const currentRole = currentUser.role || '';
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const summaryRole=ctx.companyContext?.selectedCompany?.role || currentRole;
  const restrictFinance=['прораб','главный_инженер'].includes(summaryRole);
  const hasFinanceRole = !restrictFinance && (typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole));
  const canArchiveProjects = summaryRole === 'директор' && !ctx.companyContext?.selectedCompany?.readOnly;
  const estimateScope = estimateProjectScope(projects);
  const estimatesOf = p => visibleEstimatesForCurrentUser(estimatesList)
    .filter(e=>estimateScope.belongsTo(e,p));

  const pendingSummary = React.useRef(null);
  const company = ctx.companyContext;
  React.useEffect(() => () => pendingSummary.current?.abort(), [
    user?.id, summaryRole, company?.mode, company?.selectedCompanyId, company?.selectedCompany?.companyId,
    company?.selectedCompany?.active, company?.selectedCompany?.companyActive, company?.loading, company?.error,
  ]);

  const preloadSummary = async (project, key) => {
    if (!user || company?.mode !== 'company' || !canReadProjectFinance(project, company)
        || projectAiSummaries?.[key] || !project.name) return;
    const controller = new AbortController();
    pendingSummary.current = controller;
    const { signal } = controller;
    const options = {
      signal, credentials: 'include', cache: 'no-store',
      headers: { 'X-Company-Id': String(company.selectedCompanyId), 'X-Company-Mode': 'company' },
    };
    try {
      const feature = await fetch(API + '/company/ai-feature', options);
      if (!feature.ok || (await feature.json())?.enabled !== true || signal.aborted) return;
      const response = await fetch(API + '/project-ai-summary/' + encodeURIComponent(project.name), options);
      if (!response.ok) return;
      const data = await response.json();
      if (data?.exists && !signal.aborted) {
        setProjectAiSummaries(prev => prev[key] ? prev : { ...prev, [key]: data });
      }
    } catch {
      // A failed optional read must not block the project card.
    } finally {
      if (pendingSummary.current === controller) pendingSummary.current = null;
    }
  };

  const archiveProject = async (project) => {
    try {
      const checkResponse = await fetch(API + '/projects/' + project.id + '/closure-check');
      const check = await checkResponse.json();
      if (!checkResponse.ok) throw new Error(check.detail || 'Не удалось проверить объект перед архивированием');

      const warnings = check.warnings || [];
      const warningText = warnings.length
        ? warnings.map(item => item.code === 'customerKs'
          ? '- ' + item.label + ' (' + item.count + ') — ' + formatRub(item.amount)
            + '. Сверьте поступления без привязки к КС-3.'
          : '- ' + item.label + ' — ' + item.count).join('\n')
        : 'Открытых хвостов не найдено.';
      const confirmed = (await confirmAction(
        'Завершить и отправить объект «' + project.name + '» в архив?\n\n'
        + warningText
        + '\n\nЭто только предупреждения. Все данные останутся в системе, объект можно архивировать всё равно.'
      ));
      if (!confirmed) return;

      const archiveResponse = await fetch(API + '/projects/' + project.id + '/archive', {method: 'POST'});
      const archiveResult = await archiveResponse.json();
      if (!archiveResponse.ok) throw new Error(archiveResult.detail || 'Не удалось отправить объект в архив');
      ctx.setProjects?.(current => current.map(row =>
        row.id===project.id && (row.companyId??row.company_id)===(project.companyId??project.company_id)
          ? {...row,archived:true,status:'Завершён'} : row));
      setExpandedProject(null);
      await refreshData('project-list', {afterWrite:true});
    } catch (error) {
      window.alert(error.message || 'Не удалось отправить объект в архив');
    }
  };

  const directorList = summaryRole === 'директор' && company?.mode === 'company'
    && !company.loading && !company.error && Boolean(company.selectedCompanyId);
  const scope = directorList ? JSON.stringify([user?.id, company.selectedCompanyId, Boolean(showArchive)]) : null;
  const rows = visibleProjects(showArchive ? projects.filter(projectIsClosed) : [
    ...estimateScope.currentProjects,
    ...projects.filter(project => projectIsClosed(project) && (warrantyDefects || []).some(defect => Number(defect.projectId) === Number(project.id) && defect.status !== 'Закрыт' && defect.status !== 'Устранён')),
  ]);
  const [intent] = React.useContext(RecordFocus);
  const revealReport = directorList && intent?.recordType === 'master_report'
    && intent.userId === user?.id && intent.companyId === Number(company.selectedCompanyId)
    && intent.projectId === expandedProject;
  const revealSearch = directorList && intent?.companyId === Number(company.selectedCompanyId)
    && (intent.userId == null || intent.userId === user?.id)
    && ((intent.recordType === 'project' && intent.id === expandedProject)
      || (['document', 'brigade_contract', 'contract'].includes(intent.recordType) && intent.projectId === expandedProject));
  const list = useProjectList(rows, scope, expandedProject, projectStages,
    revealReport || revealSearch ? intent : null);
  const emptyProjectMessage = () => {
    if (company?.loading) return 'Загружаем данные компании…';
    if (company?.error) return 'Не удалось загрузить данные компании. Обновите страницу.';
    if (showArchive) return 'Архив пуст';
    if (summaryRole === 'прораб') {
      return 'Нет доступных активных объектов. Проверьте выбранную компанию. Если объект должен быть в списке, уточните назначение у руководителя.';
    }
    if (isLeadershipUser && !company?.selectedCompany?.readOnly && showForm !== true) {
      return 'Нет активных объектов. Чтобы добавить объект, нажмите «Новый проект».';
    }
    return 'Нет доступных активных объектов.';
  };
  const actions = <>
    {!showArchive && isLeadershipUser && <button type="button" onClick={() => {
      setShowForm(showForm !== true);
      setEditingItem(null);
      setNewProject(createProjectForm());
    }} style={directorList ? undefined : btnO}><Plus size={16}/>Новый проект</button>}
    {(showArchive || projects.some(projectIsClosed)) && <button type="button" onClick={() => {
      setShowForm(false);
      setEditingItem(null);
      setShowArchive(!showArchive);
    }} style={directorList ? undefined : btnG}><Archive size={16}/>{showArchive ? 'Активные' : 'Архив'}</button>}
  </>;

  return (
          <div className={directorList ? 'director-objects' : undefined}
            data-tone={directorList ? (ctx.darkMode ? 'dark' : 'light') : undefined}>
            {directorList && !showArchive && !projects.some(p => Number(p.companyId ?? p.company_id) === Number(company.selectedCompanyId)) && <CompanyTraining API={API} user={user} companyContext={company}/>}
            {['директор','прораб'].includes(summaryRole) && ctx.geoCheckins?.length>0 &&
              <details style={{...card,padding:12,marginBottom:12}}>
                <summary style={{cursor:'pointer'}}>Отметки мастеров · {ctx.geoCheckins.length}</summary>
                <div style={{maxHeight:320,overflowY:'auto'}}>
                  {ctx.geoCheckins.map(row=><p key={row.id}>
                    <b>{row.userName}</b> · {row.projectName||'Без объекта'} · {row.imported?row.time:new Date(row.recordedAt).toLocaleString('ru-RU')}
                    {row.imported?' (перенесено с устройства)':''} · {row.lat.toFixed(5)}, {row.lng.toFixed(5)}
                  </p>)}
                </div>
              </details>}
            {directorList ? (
              <ProjectListTools {...list.controls} archive={showArchive}>{actions}</ProjectListTools>
            ) : (
              <div style={{display:'flex',marginBottom:'20px',flexWrap:'wrap',gap:'8px'}}>{actions}</div>
            )}
            {showArchive&&<div style={{...card,padding:'12px 14px',marginBottom:'14px',backgroundColor:C.warningLight,border:'1.5px solid '+C.warningBorder}}><p style={{margin:0,color:C.text,fontSize:'12px'}}>📦 <b>Архив закрытых объектов.</b> Здесь хранятся завершённые объекты со всеми документами, перепиской и актами только для просмотра.</p></div>}
            {!showArchive&&showForm===true&&isLeadershipUser&&(<div style={{...card,padding:'20px',marginBottom:'20px'}}>
              <h3 style={{color:C.text,marginBottom:'15px',fontWeight:'700'}}>{editingItem?'Редактировать проект':'Новый проект'}</h3>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:'10px'}}>
                <input placeholder="Название *" value={newProject.name} onChange={e=>setNewProject({...newProject,name:e.target.value})} style={{...inp,marginBottom:0}}/>
                <p style={{color:C.textSec,fontSize:'12px'}}>После создания объекта пригласите заказчика через «Пользователи → Коды приглашений», выбрав этот объект.</p>
                <ProjectCustomerSelect API={API} companyContext={ctx.companyContext} project={newProject}
                  onChange={setNewProject} style={{...inp, marginBottom:0}} />
                {newProject.client&&!newProject.clientId&&<p role="alert" style={{color:C.warning,fontSize:'12px',margin:0}}>Старое название «{newProject.client}» не связано с точной карточкой. Выберите заказчика из списка.</p>}
                <select value={newProject.status} onChange={e=>setNewProject({...newProject,status:e.target.value})} style={{...inp,marginBottom:0}}>{['Планирование','В работе','Заморожен'].map(s=><option key={s}>{s}</option>)}</select>
                {!restrictFinance&&<input placeholder="Бюджет" type="number" step="any" inputMode="decimal" value={newProject.budget} onChange={e=>setNewProject({...newProject,budget:e.target.value})} style={{...inp,marginBottom:0}}/>}
                <input placeholder="Дедлайн" type="date" value={newProject.deadline} onChange={e=>setNewProject({...newProject,deadline:e.target.value})} style={{...inp,marginBottom:0}}/>
                <select value={newProject.pricelistId||''} onChange={e=>setNewProject({...newProject,pricelistId:e.target.value?Number(e.target.value):null})} style={{...inp,marginBottom:0}}><option value="">Прайс-лист</option>{pricelists.filter(pl=>!isEstimatePricelist(pl)||Number(pl.id)===Number(newProject.pricelistId)).map(pl=><option key={pl.id} value={pl.id}>{pl.name}</option>)}</select>
                <input placeholder="Этажей (например: 3)" type="number" step="any" inputMode="decimal" value={newProject.floors||''} onChange={e=>setNewProject({...newProject,floors:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input placeholder="Литеры (например: А,Б,В)" value={newProject.liters||''} onChange={e=>setNewProject({...newProject,liters:e.target.value})} style={{...inp,marginBottom:0}}/>
                <input aria-label="Адрес объекта" placeholder="Адрес объекта" value={newProject.address||''} onChange={e=>setNewProject({...newProject,address:e.target.value})} style={{...inp,marginBottom:0}}/>
              </div>
              <div style={{alignItems:'center',flexWrap:'wrap',display:'flex',gap:'10px',marginTop:'15px'}}><SubmitButton onClick={saveProject} style={btnO}><Check size={14}/>{editingItem?'Сохранить':'Создать'}</SubmitButton><button onClick={()=>{setShowForm(false);setEditingItem(null);}} style={btnG}><X size={14}/>Отмена</button></div>
            </div>)}
            {list.rows.map(p=>{
              const isFinanceUser = hasFinanceRole && canReadProjectFinance(p, ctx.companyContext);
              const summaryKey=[p.companyId??p.company_id??ctx.companyContext?.selectedCompanyId,p.id,summaryRole].join(':');
              const displayProject={...p,budget:displayedProjectBudget(p,estimatesList),openWarrantyCount:(warrantyDefects||[]).filter(defect=>Number(defect.projectId)===Number(p.id)&&defect.status!=='Закрыт'&&defect.status!=='Устранён').length};
              const _bs=projectBudgetSpent(p);const total=_bs.total;
              const isOpen=expandedProject===p.id;
              const shouldRenderProjectOverview=isOpen&&activeProjectTab==='Общее';
              const cat=shouldRenderProjectOverview&&isFinanceUser?expByCategory(p):{};
              const economy=shouldRenderProjectOverview&&isFinanceUser?projectEconomy(p):null;
              const statusColors={'Планирование':[C.info,C.infoLight,C.infoBorder],'В работе':[C.success,C.successLight,C.successBorder],'Завершён':[C.textSec,C.bgGray,C.border],'Заморожен':[C.warning,C.warningLight,C.warningBorder]};
              return(<div key={directorList ? summaryKey : p.id} hidden={list.retained === p} className={directorList ? 'object-row' : undefined}
                style={{...card,marginBottom:'12px',overflow:'visible'}}>
                <ProjectCardHeader
                  summary={directorList ? <ProjectListSummary project={displayProject} cardBudget={p.budget ?? 0} stages={list.stagesById.get(Number(p.id))}
                    projectPlanDone={projectPlanDone} canSeeFinance={isFinanceUser} total={total}/> : undefined}
                  C={C}
                  btnG={btnG}
                  badge={badge}
                  project={displayProject}
                  statusColors={statusColors}
                  isOpen={isOpen}
                  total={total}
                  canSeeFinance={isFinanceUser}
                  canManage={isLeadershipUser && !projectIsClosed(p)}
                  canArchive={canArchiveProjects && !projectIsClosed(p)}
                  onToggle={() => {
                    pendingSummary.current?.abort();
                    setExpandedProject(isOpen ? null : p.id);
                    if (isOpen) return;
                    setActiveProjectTab(summaryRole === 'прораб' ? 'Расчёт с бригадой' : 'Общее');
                    preloadSummary(p, summaryKey);
                  }}
                  onEdit={()=>editProject(p)}
                  onArchive={()=>archiveProject(p)}
                />
                {showArchive && canArchiveProjects && projectIsClosed(p) && (
                  <RestoreProject
                    key={[summaryKey,p.name,p.archivedAt].join(':')}
                    project={p}
                    companyId={Number(p.companyId ?? p.company_id ?? ctx.companyContext?.selectedCompanyId)}
                    style={btnO}
                    onRestored={()=>{
                      ctx.setProjects?.(rows => rows.map(row => row.id===p.id &&
                        (row.companyId??row.company_id)===(p.companyId??p.company_id)
                        ? {...row,archived:false,archivedAt:null,status:'В работе'} : row));
                      setExpandedProject(null);
                      setShowArchive(false);
                      refreshData('project-list', {afterWrite:true});
                    }}
                  />
                )}
                {isOpen&&(<div style={{borderTop:'1.5px solid '+C.border}}>
                  <div style={{borderBottom:'1.5px solid '+C.border,backgroundColor:C.bg,padding:'18px 16px 10px'}}>
                    <ProjectTabsNav
                      C={C}
                    role={summaryRole}
                      activeProjectTab={activeProjectTab}
                      activeTabGroup={activeTabGroup}
                      setActiveProjectTab={setActiveProjectTab}
                      setActiveTabGroup={setActiveTabGroup}
                    />
                  </div>
                  <div style={{padding:isMobile?'12px':'20px',overflowX:'hidden'}}>
                    {activeProjectTab==='Общее'&&(
                      <ProjectOverviewTab
                        ctx={ctx}
                        project={p}
                        comparisonAmount={displayProject.budget}
                        cat={cat}
                        summaryKey={summaryKey}
                        economy={economy}
                        total={total}
                        budgetSpent={_bs}
                      />
                    )}

                    {activeProjectTab==='ИИ-контроль'&&(
                      <ProjectAiControlTab
                        C={C}
                        Bot={Bot}
                        Calculator={Calculator}
                        Check={Check}
                        Eye={Eye}
                        FileText={FileText}
                        GitBranch={GitBranch}
                        MapPin={MapPin}
                        Package={Package}
                        _normalizeUnit={_normalizeUnit}
                        acceptMaterialAliasTask={acceptMaterialAliasTask}
                        aiFindingsForProject={aiFindingsForProject}
                        aiSeverityMeta={aiSeverityMeta}
                        aiTasksForProject={aiTasksForProject}
                        badge={badge}
                        btnB={btnB}
                        btnG={btnG}
                        btnGr={btnGr}
                        btnO={btnO}
                        btnR={btnR}
                        card={card}
                        generateAiFindingsForProject={generateAiFindingsForProject}
                        isMobile={isMobile}
                        materialNameKey={materialNameKey}
                        materialReconciliationRows={materialReconciliationRows}
                        openAiTaskAction={openAiTaskAction}
                        parseAiTaskPayload={parseAiTaskPayload}
                        project={p}
                        renderEstimateChangeReconcileTask={renderEstimateChangeReconcileTask}
                        renderMaterialSupplyAction={renderMaterialSupplyAction}
                        submitAiTaskReport={submitAiTaskReport}
                        toNum={toNum}
                        updateAiFinding={updateAiFinding}
                        updateAiTask={updateAiTask}
                        uploadPhoto={uploadPhoto}
                        user={user}
                        createAiTask={createAiTask}
                        navigateTo={navigateTo}
                      />
                    )}

                    {activeProjectTab==='Проект / Обмеры'&&(
                      <ProjectMeasurementSourcesTab ctx={ctx} project={p} />
                    )}

                    {activeProjectTab==='Этапы'&&(
                      <ProjectStagesTab
                        C={C}
                        Check={Check}
                        Plus={Plus}
                        STAGE_STATUSES={STAGE_STATUSES}
                        Trash2={Trash2}
                        X={X}
                        badge={badge}
                        btnG={btnG}
                        btnO={btnO}
                        btnR={btnR}
                        card={card}
                        inp={inp}
                        isProrab={isProrab}
                        newStage={newStage}
                        project={p}
                        projectStages={projectStages}
                        saveProjectStage={saveProjectStage}
                        setNewStage={setNewStage}
                        setShowForm={setShowForm}
                        showForm={showForm}
                        updateStage={updateStage}
                        deleteStage={deleteStage}
                      />
                    )}

                    {activeProjectTab==='График'&&(
                      <ProjectScheduleTab
                        showFinance={isFinanceUser}
                        C={C}
                        ProjectScheduleSummaryPanel={ProjectScheduleSummaryPanel}
                        card={card}
                        isMobile={isMobile}
                        materialControlSummaryForProject={materialControlSummaryForProject}
                        project={p}
                        projectPayments={projectPayments}
                        projectPlanDone={projectPlanDone}
                        projectRealProgress={projectRealProgress}
                        projectStages={projectStages}
                        setActiveProjectTab={setActiveProjectTab}
                        supplierInvoices={supplierInvoices}
                        workJournal={workJournal}
                      />
                    )}

                    {DIRECTOR_MAP_FEATURE_ENABLED&&activeProjectTab==='Карта руководителя'&&(
                      <ProjectDirectorMapPanel
                        sandbox={false}
                        key={summaryKey + ':' + isFinanceUser}
                        contract={directorMapContractForProject(p, isFinanceUser)}
                        onOpenStages={()=>setActiveProjectTab('Этапы')}
                        onAction={({ item, action }) => {
                          const targetTab = directorMapActionTarget({ item, action });
                          if (targetTab) setActiveProjectTab(targetTab);
                        }}
                      />
                    )}

                    {activeProjectTab==='Запуск объекта'&&(
                      <ProjectLaunchPanel
                        key={`${p.companyId ?? p.company_id}:${p.id}`}
                        API={API}
                        C={C}
                        card={card}
                        btnB={btnB}
                        btnG={btnG}
                        btnO={btnO}
                        btnR={btnR}
                        project={p}
                        projectDocuments={(projectDocuments||[]).filter(doc=>Number(doc.companyId??doc.company_id)===Number(p.companyId??p.company_id)&&Number(doc.projectId??doc.project_id)===Number(p.id))}
                        estimates={estimatesOf(p)}
                        isMobile={isMobile}
                        onOpenDocuments={()=>setActiveProjectTab('📁 Реестр')}
                        onOpenEstimate={()=>setActiveProjectTab('Смета')}
                      />
                    )}

	                    {activeProjectTab==='Смета'&&(<div>
	                      <b style={{color:C.text,display:'block',marginBottom:'15px'}}>Смета проекта</b>
                      {!projectIsClosed(p)&&estimatesOf(p).length>0&&<button type="button" onClick={()=>openProjectEstimateRegister(p,ctx)} style={{...btnB,marginBottom:12}}>Все сметы этого объекта</button>}
                      <div style={{marginBottom:'14px',position:'relative'}}>
                        <Search size={15} style={{position:'absolute',left:'12px',top:'50%',transform:'translateY(-50%)',color:C.textMuted}}/>
                        <input placeholder='Поиск по позициям сметы (например: «демонтаж»)' value={estimateSearch||''} onChange={e=>setEstimateSearch(e.target.value)} style={{...inp,marginBottom:0,paddingLeft:'34px'}}/>
                      </div>
                      {estimateSearch&&estimateSearch.trim().length>=2&&(()=>{
                        const q=estimateSearch.toLowerCase().trim();
                        const projEstimates=estimatesOf(p);
                        const results=[];
                        projEstimates.forEach(est=>{const sects=(est.sections||(typeof est.sectionsJson==='string'?(()=>{try{return JSON.parse(est.sectionsJson||'[]')}catch(_){return []}})():est.sectionsJson)||[]);sects.forEach((sec,si)=>{(sec.items||[]).forEach((it,idx)=>{if(String(it.name||'').toLowerCase().includes(q)) results.push({estimate:est,section:sec,item:it,si,idx});});});});
                        return(<div style={{...card,padding:'12px',marginBottom:'14px',backgroundColor:C.bg}}>
                          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'8px'}}>
                            <b style={{color:C.text,fontSize:'12px'}}>Найдено: {results.length} позиций</b>
                            <button aria-label="Очистить поиск" title="Очистить поиск" onClick={()=>setEstimateSearch('')} style={{...btnG,padding:'3px 8px',fontSize:'10px'}}>×</button>
                          </div>
                          {results.length===0?<p style={{color:C.textMuted,fontSize:'12px',textAlign:'center',padding:'8px'}}>Ничего не найдено</p>:<div style={{maxHeight:'300px',overflowY:'auto'}}>{results.slice(0,100).map((r,i)=>(<button type="button" key={i}
                            onClick={async()=>{
                              if(projectIsClosed(p)){
                                const position=document.getElementById('position-'+p.id+'-'+r.estimate.id+'-'+r.si+'-'+r.idx);
                                position?.focus();
                                return;
                              }
                              const loaded=await openEstimateDetail(r.estimate);
                              if (!loaded) return;
                              if (loaded.sections?.[r.si]?.items?.[r.idx]?.name !== r.item.name) {
                                window.alert('Смета изменилась. Обновите результаты поиска.');
                                return;
                              }
                              ctx.focusEstimatePosition(loaded.id,r.si,r.idx);
                              openProjectEstimateRegister(p,ctx,true);
                            }} style={{display:'block',textAlign:'left',width:'100%',cursor:'pointer',padding:'8px 10px',borderRadius:'6px',marginBottom:'4px',backgroundColor:C.bgWhite,border:'1px solid '+C.border}}>
                            <b style={{fontSize:'12px',color:C.text,display:'block'}}>{r.item.name}</b>
                            <p style={{color:C.textMuted,margin:'2px 0 0',fontSize:'10px'}}>{'📂 '+r.section.name+' · '+fmtMeasure(r.item.quantity,r.item.unit)+(r.item.doneQuantity>0?' · сделано '+fmtMeasure(r.item.doneQuantity,r.item.unit):'')}</p>
                          </button>))}</div>}
                          {projectIsClosed(p)&&results.slice(0,100).map(r=><div key={[r.estimate.id,r.si,r.idx].join('/')} tabIndex={-1}
                            id={'position-'+p.id+'-'+r.estimate.id+'-'+r.si+'-'+r.idx} className="estimate-match">
                            <b>{r.estimate.name} · {r.section.name} · Позиция №{r.idx+1}</b>
                            <p>{r.item.name}</p>
                            <p>По смете {fmtMeasure(r.item.quantity,r.item.unit)} · Выполнено {fmtMeasure(r.item.doneQuantity||0,r.item.unit)}</p>
                          </div>)}
                        </div>);
                      })()}
                      {(()=>{
                        const projEstimates=estimatesOf(p);
                        if(projEstimates.length===0) return(<div style={{textAlign:'center',padding:'30px',color:C.textMuted}}><p>Смета не привязана</p>{!projectIsClosed(p)&&<button onClick={()=>openProjectEstimateRegister(p,ctx)} style={btnO}>Сметы этого объекта</button>}</div>);
                        return projEstimates.map(est=>(<div key={est.id} style={{...card,padding:'14px',marginBottom:'10px'}}>
                          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                            <div><b style={{color:C.text,fontSize:'13px'}}>{est.name}</b><p style={{color:C.textSec,margin:'2px 0',fontSize:'12px'}}>{estimateKindLabel(est)+' · 📁 '+estimatePackage(est)+' · v'+est.version}</p></div>
                            <div style={{display:'flex',gap:'6px'}}>
                              {!projectIsClosed(p) && <button onClick={()=>{openEstimateDetail(est);openProjectEstimateRegister(p,ctx,true);}} style={btnB}><Eye size={13}/>Открыть</button>}
                            </div>
                          </div>
                          {projectIsClosed(p) && <ArchivedEstimateDetails
                            key={[p.companyId,p.id,est.id,summaryRole].join(':')}
                            estimate={est} API={API} fmtMeasure={fmtMeasure} C={C}
                            showPrices={['директор','зам_директора','сметчик'].includes(summaryRole)}
                          />}
                        </div>));
	                      })()}
	                  </div>)}

	                    {activeProjectTab==='Сверка ЖПР'&&renderWorkJournalEstimateReconciliationPanel(p)}

	                    {activeProjectTab==='Производство работ'&&(
                      <ProjectWorkJournalPanel
                        resolveReportNotice={ctx.resolveReportNotice}
                        setShowNotifications={ctx.setShowNotifications}
                        API={API} companyContext={ctx.companyContext} user={user} onChanged={refreshData}
                        project={p}
                        projects={projects}
                        workJournal={workJournal}
                        interimActs={ctx.interimActs}
                        relatedJournals={<ProjectJournalsHubTab
                          C={C}
                          card={card}
                          hiddenActs={hiddenActs}
                          prescriptionsList={prescriptionsList}
                          project={p}
                          projectJournalDiagnostics={projectJournalDiagnostics}
                          setActiveProjectTab={setActiveProjectTab}
                          tbJournal={tbJournal}
                          weatherLog={weatherLog}
                        />}
                        workJournalPage={workJournalPage}
                        loadWorkJournalPage={loadWorkJournalPage}
                        weatherLog={weatherLog}
                        listSearch={listSearch}
                        setListSearch={setListSearch}
                        matchSearch={matchSearch}
                        setShowJournalTableModal={setShowJournalTableModal}
                        showPreview={showPreview}
                        buildJPRContent={buildJPRContent}
                        showStatement={showStatement}
                        setEditingJournal={setEditingJournal}
                        getActStatusForJournal={getActStatusForJournal}
                        setEditingAct={setEditingAct}
                        openConfirmModal={openConfirmModal}
                        setRejectingEntry={setRejectingEntry}
                        canConfirm={isProrab()}
                        showCustomerTotals={['директор','зам_директора','бухгалтер','сметчик','главный_инженер'].includes(summaryRole)}
                        fileSrc={fileSrc}
                        setShowPhotoModal={setShowPhotoModal}
                        C={C}
                        inp={inp}
                        btnB={btnB}
                        btnG={btnG}
                        btnGr={btnGr}
                        btnR={btnR}
                        badge={badge}
                      />
                    )}

                    {activeProjectTab==='Помещения'&&(
                      <ProjectRoomsTab ctx={ctx} project={p} />
                    )}

                    {activeProjectTab==='Чек-листы'&&(
                      <ProjectChecklistsTab
                        API={API}
                        C={C}
                        CHECKLIST_TEMPLATES={CHECKLIST_TEMPLATES}
                        Check={Check}
                        ChevronDown={ChevronDown}
                        ChevronUp={ChevronUp}
                        Plus={Plus}
                        X={X}
                        btnG={btnG}
                        btnO={btnO}
                        card={card}
                        checklistItems={checklistItems}
                        checklists={checklists}
                        inp={inp}
                        isProrab={isProrab}
                        loadChecklistItems={loadChecklistItems}
                        newChecklist={newChecklist}
                        newChecklistItem={newChecklistItem}
                        project={p}
                        saveChecklist={saveChecklist}
                        selectedChecklist={selectedChecklist}
                        setNewChecklist={setNewChecklist}
                        setNewChecklistItem={setNewChecklistItem}
                        setSelectedChecklist={setSelectedChecklist}
                        setShowForm={setShowForm}
                        showForm={showForm}
                        toggleChecklistItem={toggleChecklistItem}
                      />
                    )}

                    {activeProjectTab==='Изменения к смете'&&(
                      <ProjectEstimateChangesTab ctx={ctx} project={p} />
                    )}

                    {activeProjectTab==='Сверки смет'&&renderEstimateReconciliationsPanel(p)}

                    {activeProjectTab==='Расчёт с бригадой'&&(
                      <ProjectBrigadeCalculationTab
                        companyContext={ctx.companyContext} user={user} onChanged={refreshData}
                        project={p}
                        brigadeContracts={brigadeContracts}
                        smetaTotal={projectPlanDone(p).plan}
                        showBrigadeForm={showBrigadeForm}
                        setShowBrigadeForm={setShowBrigadeForm}
                        newBrigadeContract={newBrigadeContract}
                        setNewBrigadeContract={setNewBrigadeContract}
                        staff={staff}
                        masterProfiles={masterProfiles}
                        users={users}
                        pricelists={pricelists}
                        setBrigadeContracts={setBrigadeContracts}
                        setSelectedBrigadeContract={setSelectedBrigadeContract}
                        setBrigadeContractItems={setBrigadeContractItems}
                        setBrigadePayments={setBrigadePayments}
                        selectedBrigadeContract={selectedBrigadeContract}
                        brigadeContractItems={brigadeContractItems}
                        brigadePayments={brigadePayments}
                        estimatesList={estimatesList}
                        newBrigadeItem={newBrigadeItem}
                        setNewBrigadeItem={setNewBrigadeItem}
                        UNITS={UNITS}
                        showLeadership={isLeadershipUser}
                        brigadeCoef={brigadeCoef}
                        setBrigadeCoef={setBrigadeCoef}
                        showFinance={isFinanceUser}
                        companyRequisites={companyRequisites}
                        companyName={companyName}
                        normalizeMeasure={normalizeMeasure}
                        toNum={toNum}
                        fmtMeasure={fmtMeasure}
                        userName={currentUser.name || ''}
                        setNewBrigadePayment={setNewBrigadePayment}
                        setShowBrigadePayModal={setShowBrigadePayModal}
                        deleteBrigadePayment={deleteBrigadePayment}
                        showPreview={showPreview}
                        uploadPhoto={uploadPhoto}
                        fileSrc={fileSrc}
                        openBrigadeContract={openBrigadeContract}
                        C={C}
                        card={card}
                        inp={inp}
                        btnO={btnO}
                        btnG={btnG}
                        btnB={btnB}
                        btnR={btnR}
                        tbl={tbl}
                        tblH={tblH}
                        tblC={tblC}
                      />
                    )}
                    {activeProjectTab==='Материалы'&&(
                      <ProjectMaterialsTab ctx={ctx} project={p} projectJournalDiagnostics={projectJournalDiagnostics} />
                    )}

                    {activeProjectTab==='Чат'&&(
                      <ProjectChatTab
                        C={C}
                        btnG={btnG}
                        btnO={btnO}
                        fileSrc={fileSrc}
                        inp={inp}
                        companyId={ctx.companyContext?.selectedCompanyId}
                        loadProjectChat={loadProjectChat}
                        project={p}
                        projectChatMessage={projectChatMessage}
                        projectChatMessages={projectChatMessages}
                        roleColor={roleColor}
                        sendProjectChatMessage={sendProjectChatMessage}
                        setProjectChatMessage={setProjectChatMessage}
                        setShowPhotoModal={setShowPhotoModal}
                        user={user}
                      />
                    )}

                    {activeProjectTab==='Финансы'&&!restrictFinance&&(
                      <ProjectFinanceTab
                        projectDocuments={projectDocuments}
                        C={C}
                        EXPENSE_CATEGORIES={EXPENSE_CATEGORIES}
                        ProjectFinancePanel={ProjectFinancePanel}
                        accountablePayments={accountablePayments}
                        btnB={btnB}
                        btnG={btnG}
                        btnO={btnO}
                        btnR={btnR}
                        card={card}
                        expByCategory={expByCategory}
                        fileSrc={fileSrc}
                        formatSignedRub={formatSignedRub}
                        isFinanceRole={isFinanceUser}
                        role={summaryRole}
                        brigadeContracts={brigadeContracts}
                        openBrigadeContract={openBrigadeContract}
                        setBrigadeContracts={ctx.setBrigadeContracts}
                        isLeadership={['директор','бухгалтер','сметчик'].includes(summaryRole)}
                        inp={inp}
                        loadAll={() => refreshData('project-finance')}
                        manualExpenses={manualExpenses}
                        ownExpenses={ownExpenses}
                        project={p}
                        projectPaymentInAmount={projectPaymentInAmount}
                        projectPaymentSignedAmount={projectPaymentSignedAmount}
                        projectPayments={projectPayments}
                        setAddExpenseProject={setAddExpenseProject}
                        setNewAccountable={setNewAccountable}
                        setNewManualExpense={setNewManualExpense}
                        setShowAccountableForm={setShowAccountableForm}
                        setShowBalanceDetails={setShowBalanceDetails}
                        setShowPhotoModal={setShowPhotoModal}
                        showBalanceDetails={showBalanceDetails}
                        user={user}
                      />
                    )}
                    {activeProjectTab==='Предписания'&&(
                      <ProjectPrescriptionsPanel
                        projectId={p.id}
                        projectName={p.name}
                        doPrint={doPrint}
                        prescriptionsList={prescriptionsList}
                        inspectionOrders={inspectionOrders}
                        workJournal={workJournal}
                        showForm={showForm}
                        setShowForm={setShowForm}
                        newPrescription={newPrescription}
                        setNewPrescription={setNewPrescription}
                        savePrescription={savePrescription}
                        loadAll={() => refreshData('project-prescriptions')}
                        uploadPhoto={uploadPhoto} fileSrc={fileSrc} setShowPhotoModal={setShowPhotoModal}
                        C={C}
                        card={card}
                        inp={inp}
                        btnO={btnO}
                        btnG={btnG}
                        btnGr={btnGr}
                        badge={badge}
                        createAiTask={createAiTask}
                        navigateTo={navigateTo}
                        user={user}
                        companyId={p.companyId ?? p.company_id ?? ctx.companyContext?.selectedCompanyId}
                      />
                    )}

                    {activeProjectTab==='Журнал ТБ'&&(
                      <ProjectSafetyJournalPanel user={user} users={users} refreshData={refreshData}
                        project={p}
                        projectName={p.name}
                        tbJournal={tbJournal}
                        showForm={showForm}
                        setShowForm={setShowForm}
                        newTbEntry={newTbEntry}
                        setNewTbEntry={setNewTbEntry}
                        newParticipant={newParticipant}
                        setNewParticipant={setNewParticipant}
                        listSearch={listSearch}
                        setListSearch={setListSearch}
                        tbTypes={TB_TYPES_GOST}
                        tbInstructions={TB_INSTRUCTIONS}
                        saveTbEntry={saveTbEntry}
                        matchSearch={matchSearch}
                        showPreview={showPreview}
                        buildTBContent={buildTBContent}
                        C={C}
                        card={card}
                        inp={inp}
                        btnO={btnO}
                        btnG={btnG}
                        btnB={btnB}
                        btnR={btnR}
                      />
                    )}
                    {activeProjectTab==='АОСР'&&(
                      <ProjectHiddenWorksActsPanel
                        key={summaryKey}
                        projectName={p.name}
                        projectId={p.id}
                        companyId={ctx.companyContext?.mode === 'company' ? ctx.companyContext.selectedCompanyId : null}
                        userRole={summaryRole}
                        workJournal={workJournal}
                        hiddenActs={hiddenActs}
                        setEditingAct={setEditingAct}
                        setHiddenActs={setHiddenActs}
                        showPreview={showPreview}
                        buildHiddenActContent={buildHiddenActContent}
                        showDelete={isLeadershipUser}
                        C={C}
                        card={card}
                        tbl={tbl}
                        tblH={tblH}
                        tblC={tblC}
                        btnB={btnB}
                        btnG={btnG}
                        btnR={btnR}
                      />
                    )}
                  {activeProjectTab==='Погода'&&(
                    <ProjectWeatherTab
                      C={C}
                      card={card}
                      project={p}
                      weatherLog={weatherLog}
                      scopeKey={[user?.id,ctx.companyContext?.selectedCompanyId,summaryRole,ctx.companyContext?.mode].join('/')}
                      canWrite={!projectIsClosed(p)&&canWriteProjectWeather(p,ctx.companyContext,user)}
                      saveWeather={ctx.saveWeather}
                      inp={inp} btnO={btnO} btnG={btnG}
                    />
                  )}
                  {activeProjectTab==='📁 Реестр'&&(
                    <ProjectDocumentsRegistryPanel
                      projectId={p.id}
                      projectName={p.name}
                      projectCustomerName={p.client}
                      projectClientId={p.clientId}
                      companyContext={ctx.companyContext}
                      companyId={p.companyId ?? p.company_id ?? ctx.companyContext?.selectedCompanyId}
                      refreshProjectList={() => refreshData('project-list', {afterWrite:true})}
                      relatedDocuments={[[ctx.contracts,'Договор исполнителя'],[brigadeContracts,'Договор бригады'],
                        [ctx.interimActs,'Акт исполнителя'],[ctx.hiddenActs,'АОСР'],[projectLetters,'Письмо']]
                        .flatMap(([rows,kind])=>(rows||[]).map(row=>({...row,kind})))}
                      projectDocuments={projectDocuments}
                      workJournal={workJournal}
                      newProjectDoc={newProjectDoc}
                      setNewProjectDoc={setNewProjectDoc}
                      showDocForm={showDocForm}
                      setShowDocForm={setShowDocForm}
                      uploadingDoc={uploadingDoc}
                      setUploadingDoc={setUploadingDoc}
                      uploadPhoto={uploadPhoto}
                      fileSrc={fileSrc}
                      loadAll={() => refreshData('project-documents')}
                      user={user}
                      C={C}
                      card={card}
                      inp={inp}
                      btnO={btnO}
                      btnG={btnG}
                      btnB={btnB}
                      btnR={btnR}
                      createAiTask={createAiTask}
                      navigateTo={navigateTo}
                      showPreview={showPreview}
                      doPrint={doPrint}
                    />
                  )}
                  {activeProjectTab==='✉️ Переписка'&&(
                    <ProjectLettersPanel
                      projectId={p.id}
                      projectCompanyId={p.companyId ?? p.company_id}
                      projectName={p.name}
                      projectLetters={projectLetters}
                      newLetter={newLetter}
                      setNewLetter={setNewLetter}
                      showLetterForm={showLetterForm}
                      setShowLetterForm={setShowLetterForm}
                      uploadingLetter={uploadingLetter}
                      setUploadingLetter={setUploadingLetter}
                      uploadPhoto={uploadPhoto}
                      fileSrc={fileSrc}
                      loadAll={() => refreshData('project-letters')}
                      user={user}
                      C={C}
                      card={card}
                      inp={inp}
                      btnO={btnO}
                      btnG={btnG}
                      btnB={btnB}
                      btnR={btnR}
                    />
                  )}
                  {activeProjectTab==='КС-2'&&(
                    <ProjectPrintDocumentCard
                      C={C}
                      Eye={Eye}
                      btnO={btnO}
                      card={card}
                      description="Черновик по смете заказчика. Показывает ранее включённые объёмы и остаток после предыдущих КС-2. Подписи сторон и подтверждение директора фиксируются отдельно в реестре."
                      icon="📄"
                      openLabel="КС-2"
                      onOpen={()=>showStatement('КС-2',p)}
                      title="Акт о приёмке выполненных работ (КС-2)"
                    />
                  )}
                  {activeProjectTab==='КС-3'&&(
                    <ProjectPrintDocumentCard
                      C={C}
                      Eye={Eye}
                      btnO={btnO}
                      card={card}
                      description="Справка по подтверждённым КС-2 одного договора. Сумма КС-3 не складывается повторно с этими актами. Оплата учитывается только по КС-3."
                      icon="📋"
                      openLabel="КС-3"
                      onOpen={()=>showStatement('КС-3',p)}
                      title="Справка о стоимости выполненных работ (КС-3)"
                    />
                  )}
                  {activeProjectTab==='Акты технадзора'&&(
                    <ProjectSupervisorActsTab
                      C={C}
                      card={card}
                      fileSrc={fileSrc}
                      project={p}
                      setShowPhotoModal={setShowPhotoModal}
                      supervisorActs={supervisorActs}
                    />
                  )}
                  {activeProjectTab==='Замечания ГСН'&&(
                    <ProjectInspectionOrdersTab
                      API={API}
                      C={C}
                      Check={Check}
                      Plus={Plus}
                      Trash2={Trash2}
                      badge={badge}
                      btnG={btnG}
                      btnGr={btnGr}
                      btnO={btnO}
                      btnR={btnR}
                      card={card}
                      createInspectionOrderForm={createInspectionOrderForm}
                      inp={inp}
                      inspectionOrders={inspectionOrders}
                      newInspOrder={newInspOrder}
                      project={p}
                      refreshData={refreshData}
                      setNewInspOrder={setNewInspOrder}
                      setShowForm={setShowForm}
                      showForm={showForm}
                    />
                  )}
                  {activeProjectTab==='Гарантия'&&(
                    <ProjectWarrantyTab
                      API={API}
                      C={C}
                      Check={Check}
                      Plus={Plus}
                      Trash2={Trash2}
                      badge={badge}
                      btnG={btnG}
                      btnGr={btnGr}
                      btnO={btnO}
                      btnR={btnR}
                      card={card}
                      createWarrantyDefectForm={createWarrantyDefectForm}
                      inp={inp}
                      newWarrantyDefect={newWarrantyDefect}
                      project={p}
                      refreshData={refreshData}
                      setNewWarrantyDefect={setNewWarrantyDefect}
                      setWarrantyEditForm={setWarrantyEditForm}
                      user={user}
                      uploadPhoto={uploadPhoto}
                      warrantyDefects={warrantyDefects}
                      warrantyEditForm={warrantyEditForm}
                    />
                  )}
                  {activeProjectTab==='Входной контроль'&&(
                    <div>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',flexWrap:'wrap',gap:'10px'}}>
                        <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>📦 Журнал входного контроля материалов</b>
                        <span style={{fontSize:'11px',color:C.textMuted}}>СП 48.13330.2019 · автозаполняется из накладных</span>
                      </div>
                      {journalIssue(p, ['inspections']) ? journalLoadNotice(journalIssue(p, ['inspections'])) : <ProjectMaterialInspectionTab
                        C={C}
                        Eye={Eye}
                        badge={badge}
                        btnB={btnB}
                        btnG={btnG}
                        buildMaterialInspectionContent={buildMaterialInspectionContent}
                        card={card}
                        journalDiagnosticMode={journalDiagnosticMode}
                        journalPackage={journalPackage}
                        materialInspections={materialInspections}
                        project={p}
                        projectJournalDiagnostics={projectJournalDiagnostics}
                        setEditingInspection={setEditingInspection}
                        setJournalDiagnosticMode={setJournalDiagnosticMode}
                        showPreview={showPreview}
                        tbl={tbl}
                        tblC={tblC}
                        tblH={tblH}
                        toNum={toNum}
                      />}
                    </div>
                  )}
                  {activeProjectTab==='Кабельная продукция'&&(
                    <div>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'15px',flexWrap:'wrap',gap:'10px'}}>
                        <b style={{color:C.text,fontSize:'15px',fontWeight:'700'}}>⚡ Журнал кабельной продукции</b>
                        <span style={{fontSize:'11px',color:C.textMuted}}>Электрика · СКС · пожарка · слаботочка</span>
                      </div>
                      {journalIssue(p, ['cables']) ? journalLoadNotice(journalIssue(p, ['cables'])) : <ProjectCableJournalTab
                        C={C}
                        Eye={Eye}
                        badge={badge}
                        btnB={btnB}
                        btnG={btnG}
                        buildCableJournalContent={buildCableJournalContent}
                        cableJournal={cableJournal}
                        cableTypeOf={cableTypeOf}
                        card={card}
                        journalDiagnosticMode={journalDiagnosticMode}
                        journalPackage={journalPackage}
                        project={p}
                        projectJournalDiagnostics={projectJournalDiagnostics}
                        setEditingCable={setEditingCable}
                        setJournalDiagnosticMode={setJournalDiagnosticMode}
                        showPreview={showPreview}
                        tbl={tbl}
                        tblC={tblC}
                        tblH={tblH}
                        toNum={toNum}
                      />}
                    </div>
                  )}
                  </div>
                </div>)}
              </div>);
            })}
            {!directorList && rows.length === 0 && (
              <div role="status" style={{ ...card, padding:'24px 16px', textAlign:'center', color:C.textSec }}>
                <FolderKanban aria-hidden="true" size={36} color={ctx.darkMode ? '#75e3bd' : '#006b51'}/>
                <p style={{ margin:'10px auto 0', maxWidth:'44ch', fontSize:'14px', lineHeight:1.5 }}>
                  {emptyProjectMessage()}
                </p>
              </div>
            )}
          </div>
  );
}
