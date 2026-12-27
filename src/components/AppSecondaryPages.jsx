import React from 'react';
import { projectIsClosed } from '../features/estimates/estimateProjectScope';
import {
  ActivityLogPage,
  AnalyticsPage,
  AssignmentsPage,
  CompanyChatPage,
  CrmPage,
  MyExpensesPage,
  SettingsPage,
  WeatherPage,
} from '../app/lazyComponents';

export default function AppSecondaryPages({ activePage, ui, constants, state, actions }) {
  const { API, C, badge, btnB, btnG, btnO, btnR, card, inp, isMobile, tbl, tblC, tblH } = ui;
  const { CRM_STAGES, EXPENSE_CATEGORIES, ROLE_LABELS } = constants;
  const {
    accountablePayments,
    activityLog,
    aiTasks,
    auditLog,
    companyChatMessage,
    companyContext,
    companyDocuments,
    companyMessages,
    companyReqForm,
    companyRequisites,
    contracts,
    clients,
    editingItem,
    estimatesList,
    expandedClient,
    expByCategory,
    fileSrc,
    leads,
    listSearch,
    newClient,
    newCompanyDoc,
    newLead,
    ownExpenses,
    projects,
    settingsTab,
    showForm,
    staff,
    suppliers,
    user,
    users,
    weatherLog,
    workJournal,
  } = state;
  const {
    appendPhotos,
    acceptAiTask,
    canAccess,
    closeAiTask,
    createAiTask,
    createProjectFromLead,
    deleteClient,
    deleteLead,
    isFinanceRole,
    loadAll,
    matchSearch,
    navigateTo,
    roleColor,
    saveClient,
    saveCompanyRequisites,
    saveLead,
    sendCompanyChatMessage,
    setCompanyChatMessage,
    setCompanyReqForm,
    setCompanyRequisites,
    setEditingItem,
    setExpandedClient,
    setExpandedProject,
    setActiveProjectTab,
    setActiveTabGroup,
    setShowArchive,
    setLeads,
    setListSearch,
    setNewClient,
    setNewCompanyDoc,
    setNewLead,
    setReportingPayment,
    setSettingsTab,
    setShowForm,
    setShowOwnExpenseForm,
    setShowPhotoModal,
    showPreview,
    openAiTaskAction,
    refreshData,
    submitAiTaskReport,
    uploadPhoto,
    visibleProjects,
  } = actions;
  const isFinanceUser = typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole);

  return (
    <>
      {activePage === 'weather' && (
        <WeatherPage C={C} btnG={btnG} card={card}
          projects={companyContext?.mode==='company'&&typeof visibleProjects==='function'?visibleProjects(projects).filter(p=>Number(p.companyId??p.company_id)===Number(companyContext.selectedCompanyId)):[]}
          weatherLog={weatherLog}
          openProjectWeather={canAccess?.('projects') ? project=>{
            navigateTo('projects');
            setExpandedProject(project.id);
            setActiveProjectTab('Погода');
            setActiveTabGroup('work');
            setShowArchive(projectIsClosed(project));
          } : undefined}
        />
      )}

      {activePage === 'myexpenses' && (
        <MyExpensesPage
          API={API}
          companyContext={companyContext}
          C={C}
          EXPENSE_CATEGORIES={EXPENSE_CATEGORIES}
          accountablePayments={accountablePayments}
          btnO={btnO}
          card={card}
          fileSrc={fileSrc}
          ownExpenses={ownExpenses}
          staff={staff}
          projectOptions={projects}
          setReportingPayment={setReportingPayment}
          setShowOwnExpenseForm={setShowOwnExpenseForm}
          setShowPhotoModal={setShowPhotoModal}
          user={user}
        />
      )}

      {activePage === 'settings' && isFinanceUser && (
        <SettingsPage
          key={companyContext?.selectedCompanyId || 'no-company'}
          selectedCompanyId={companyContext?.selectedCompanyId}
          API={API}
          C={C}
          btnB={btnB}
          btnG={btnG}
          btnO={btnO}
          btnR={btnR}
          card={card}
          companyDocuments={companyDocuments}
          companyReqForm={companyReqForm}
          companyRequisites={companyRequisites}
          inp={inp}
          loadAll={loadAll}
          newCompanyDoc={newCompanyDoc}
          saveCompanyRequisites={saveCompanyRequisites}
          setCompanyReqForm={setCompanyReqForm}
          setCompanyRequisites={setCompanyRequisites}
          setNewCompanyDoc={setNewCompanyDoc}
          setShowForm={setShowForm}
          setShowPhotoModal={setShowPhotoModal}
          settingsTab={settingsTab}
          setSettingsTab={setSettingsTab}
          showForm={showForm}
          uploadPhoto={uploadPhoto}
          user={user}
        />
      )}

      {activePage === 'analytics' && (
        <AnalyticsPage estimates={estimatesList}
          C={C}
          badge={badge}
          card={card}
          contracts={contracts}
          expByCategory={expByCategory}
          projects={projects}
          staff={staff}
          suppliers={suppliers}
          tbl={tbl}
          tblC={tblC}
          tblH={tblH}
          workJournal={workJournal}
        />
      )}

      {activePage === 'assignments' && (
        <AssignmentsPage
          key={`${user?.id}:${companyContext?.mode}:${companyContext?.selectedCompanyId || user?.companyId}`}
          API={API}
          C={C}
          acceptAiTask={acceptAiTask}
          aiTasks={aiTasks}
          btnB={btnB}
          btnG={btnG}
          btnO={btnO}
          btnR={btnR}
          card={card}
          closeAiTask={closeAiTask}
          createAiTask={createAiTask}
          estimates={estimatesList}
          inp={inp}
          isMobile={isMobile}
          openAiTaskAction={openAiTaskAction}
          projects={projects}
          refreshData={refreshData}
          selectedCompanyId={companyContext?.selectedCompanyId}
          selectedCompanyRole={companyContext?.selectedCompany?.role}
          selectedCompanyMode={companyContext?.mode}
          showPreview={showPreview}
          submitAiTaskReport={submitAiTaskReport}
          uploadPhoto={uploadPhoto}
          user={user}
          users={users}
        />
      )}

      {activePage === 'crm' && (
        <CrmPage
          managerDay={user?.role === 'менеджер_crm' && !companyContext?.loading
            && companyContext?.mode === 'company' && Number(companyContext.selectedCompanyId) > 0
            && Number(companyContext.selectedCompany?.companyId) === Number(companyContext.selectedCompanyId)
            && companyContext.selectedCompany?.role === 'менеджер_crm'
            && companyContext.selectedCompany.active !== false && companyContext.selectedCompany.companyActive !== false
            && typeof canAccess === 'function' && canAccess('crm')}
          API={API}
          C={C}
          CRM_STAGES={CRM_STAGES}
          btnG={btnG}
          btnB={btnB}
          btnO={btnO}
          btnR={btnR}
          card={card}
          createProjectFromLead={createProjectFromLead}
          deleteLead={deleteLead}
          editingItem={editingItem}
          inp={inp}
          leads={leads}
          newLead={newLead}
          saveLead={saveLead}
          setEditingItem={setEditingItem}
          setLeads={setLeads}
          setNewLead={setNewLead}
          setShowForm={setShowForm}
          showForm={showForm}
          isMobile={isMobile}
          appendPhotos={appendPhotos}
          uploadPhoto={uploadPhoto}
          fileSrc={fileSrc}
          setShowPhotoModal={setShowPhotoModal}
          users={users}
          showClientsTab={typeof canAccess === 'function' && canAccess('clients')}
          clients={clients}
          projects={projects}
          newClient={newClient}
          setNewClient={setNewClient}
          saveClient={saveClient}
          deleteClient={deleteClient}
          listSearch={listSearch}
          setListSearch={setListSearch}
          expandedClient={expandedClient}
          setExpandedClient={setExpandedClient}
          matchSearch={matchSearch}
        />
      )}

      {activePage === 'activitylog' && (
        <ActivityLogPage
          users={users}
          C={C}
          tbl={tbl}
          tblH={tblH}
          tblC={tblC}
          activityLog={activityLog}
          auditLog={auditLog}
          companyKey={`${companyContext?.mode || ''}:${companyContext?.selectedCompanyId || ''}`}
          roleLabels={ROLE_LABELS}
          isMobile={isMobile}
        />
      )}

      {activePage === 'companychat' && (
        <CompanyChatPage
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          companyMessages={companyMessages}
          user={user}
          roleColor={roleColor}
          fileSrc={fileSrc}
          setShowPhotoModal={setShowPhotoModal}
          companyChatMessage={companyChatMessage}
          setCompanyChatMessage={setCompanyChatMessage}
          uploadPhoto={uploadPhoto}
          sendCompanyChatMessage={sendCompanyChatMessage}
        />
      )}
    </>
  );
}
