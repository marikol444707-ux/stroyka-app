import React from 'react';
import CashDesk from '../features/payments/CashDesk';
import SabyExchange from '../features/saby/SabyExchange';
import OneCExchange from '../features/payments/OneCExchange';
import AccountingTabsNav from './AccountingTabsNav';
import AccountingSummaryPanel from './AccountingSummaryPanel';
import AccountingPaymentsPanel from './AccountingPaymentsPanel';
import AccountingExpenseReportsPanel from './AccountingExpenseReportsPanel';
import AccountingAuditPanel from './AccountingAuditPanel';
import AccountingDocumentsPanel from './AccountingDocumentsPanel';
import WaybillPrintPanel from './WaybillPrintPanel';
import AccountingIncomingDocumentsPanel from './AccountingIncomingDocumentsPanel';
import AccountingSupplierDocumentsPanel from './AccountingSupplierDocumentsPanel';
import AccountingSalaryPanel from './AccountingSalaryPanel';
import AccountingActsPanel from './AccountingActsPanel';
import AccountingContractsPanel from './AccountingContractsPanel';
import AccountingPerformerClosingPanel from './AccountingPerformerClosingPanel';
import AccountingSupplierContracts from '../features/supplier-payments/AccountingSupplierContracts';
import SupplierReconciliationPanel from '../features/accounting/SupplierReconciliationPanel';
import AccountingExceptionChecksPanel from '../features/accounting-exception-checks/AccountingExceptionChecksPanel';

export default function AccountingPage(props) {
  const {
    API,
    accountingTab,
    setAccountingTab,
    setShowForm,
    isLeadership,
    loadAuditLog,
    btnO,
    btnG,
    C,
    card,
    companyContext = {},
    projects,
    estimatesList,
    projectPayments,
    projectPaymentInAmount,
    ownExpenses,
    manualExpenses,
    accountablePayments,
    supplierInvoices,
    brigadeContracts,
    piecework,
    timesheet,
    daysInMonth,
    isFinanceRole,
    inp,
    btnGr,
    matchSearch,
    listSearch,
    setListSearch,
    toNum,
    user,
    refreshData,
    setShowReimburseModal,
    setReportingPayment,
    interimActs,
    expandedProject,
    setExpandedProject,
    btnB,
    btnR,
    badge,
    showForm,
    newContract,
    setNewContract,
    resolveContractPerformer,
    contractRequisitesWarning,
    createContract,
    staff,
    contracts,
    projectDocuments,
    normalizePersonKey,
    allBrigadePayments,
    pdConsents,
    allBrigadeItems,
    showPreview,
    buildContractContent,
    deleteContract,
    workJournal,
    unexpectedWorksList,
    isApprovedEstimateChangeStatus,
    expandedActDate,
    setExpandedActDate,
    fmtMeasure,
    newAct,
    setNewAct,
    masterProfiles,
    createInterimAct,
    buildActContent,
    fileSrc,
    uploadPhoto,
    setShowPhotoModal,
    setShowPayActModal,
    deleteInterimAct,
    buildBrigadeActContent,
    accountingDocProject,
    setAccountingDocProject,
    projectPlanDone,
    materialControlSummaryForProject,
    invoices,
    warehouseInvoiceEstimateControl,
    buildPassportContent,
    showStatement,
    buildJPRContent,
    buildM29Content,
    buildAOSKContent,
    buildKS11Content,
    buildKS14Content,
    buildIGDContent,
    buildExecPackageContent,
    buildVATBookContent,
    buildInvoiceContent,
    suppliers,
    buildM2Content,
    buildM8Content,
    buildMaterialRequirementContent,
    buildSpecJournalContent,
    salaryMonth,
    setSalaryMonth,
    salaryEdits,
    payrollExtras,
    tools,
    setSalaryEdit,
    salaryPayments,
    setSalaryPayments,
    paySalary,
    setPayrollExtra,
    newExpenseReport,
    setNewExpenseReport,
    expenseReports,
    auditLog,
    setAuditLog,
    tbl,
    tblH,
    tblC,
    isMobile,
  } = props;

  const accountingRole = companyContext?.selectedCompany?.role || user?.role;
  const companyId = Number(companyContext.selectedCompanyId);
  const desk = {API, companyId, role:accountingRole, projects, refreshData};
  const scope = [companyId,accountingRole,user?.id].join('/');
  const auditAllowed = isLeadership && ['директор', 'зам_директора'].includes(accountingRole);
  const payrollAllowed = accountingRole !== 'зам_директора';
  return (
    <div>
      <AccountingTabsNav role={accountingRole}
        accountingTab={accountingTab}
        setAccountingTab={setAccountingTab}
        setShowForm={setShowForm}
        isLeadership={auditAllowed}
        loadAuditLog={loadAuditLog}
        btnO={btnO}
        btnG={btnG}
      />

      {['cash','exchange','saby'].includes(accountingTab) && ['бухгалтер','директор'].includes(accountingRole) && (
        !companyId || companyContext.mode === 'all_companies' ? <p>Выберите одну компанию для работы.</p> :
          accountingTab === 'cash' ? <CashDesk key={scope} {...desk} staff={staff}/> :
            accountingTab === 'saby' ? <SabyExchange key={scope} {...desk}/> : <OneCExchange key={scope} {...desk}/>
      )}

      {accountingTab === 'reconciliation' && (
        <section style={{ ...card, padding: 16, marginBottom: 16 }}>
          <b>Сверка связей</b>
          <p>Сравните платёж с основанием и проверьте, к какому счёту привязана накладная.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {[['payments', 'Проверить платёж'], ['supplierDocs', 'Сверить документы поставщика'],
              ['incoming', 'Открыть входящие']].map(([tab, label]) => (
              <button key={tab} type="button" style={{ ...btnG, minHeight: 44, whiteSpace: 'normal' }}
                onClick={() => { setShowForm(false); setAccountingTab(tab); }}>
                {label}
              </button>
            ))}
          </div>
        </section>
      )}
      {['summary', 'reconciliation'].includes(accountingTab) && (
          <AccountingExceptionChecksPanel
            key={scope}
            API={API}
            C={C}
            card={card}
            companyMode={companyContext.mode}
            invoices={invoices}
            isMobile={isMobile}
            projects={projects}
            refreshData={refreshData}
            selectedCompanyId={companyContext.selectedCompanyId}
            supplierInvoices={supplierInvoices}
            user={user}
          />
      )}
      {accountingTab === 'summary' && (
          <AccountingSummaryPanel canSeeProfit={['директор','бухгалтер','сметчик'].includes(companyContext?.selectedCompany?.role || user?.role)} showCompanyResult={['директор','бухгалтер'].includes(companyContext?.selectedCompany?.role || user?.role)} selectedCompanyId={companyContext.selectedCompanyId} expenseReports={expenseReports}
            staff={staff} interimActs={interimActs} expByCategory={props.expByCategory} estimatesList={estimatesList}
            C={C}
            card={card}
            projects={projects}
            projectPayments={projectPayments}
            projectPaymentInAmount={projectPaymentInAmount}
            ownExpenses={ownExpenses}
            manualExpenses={manualExpenses}
            accountablePayments={accountablePayments}
            supplierInvoices={supplierInvoices}
            brigadeContracts={brigadeContracts}
            piecework={piecework}
            isLeadership={isLeadership}
            invoices={invoices}
            warehouseInvoiceEstimateControl={warehouseInvoiceEstimateControl}
            setAccountingTab={setAccountingTab}
          />
      )}

      {accountingTab === 'incoming' && (
        <>
        <AccountingIncomingDocumentsPanel
          projects={projects}
          companyContext={companyContext}
          user={user}
          C={C}
          card={card}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnR={btnR}
          btnGr={btnGr}
          inp={inp}
          invoices={invoices}
          supplierInvoices={supplierInvoices}
          suppliers={suppliers}
          warehouseInvoiceEstimateControl={warehouseInvoiceEstimateControl}
          fileSrc={fileSrc}
          setShowPhotoModal={setShowPhotoModal}
          showPreview={showPreview}
          buildInvoiceContent={buildInvoiceContent}
          uploadPhoto={uploadPhoto}
          refreshData={refreshData}
          badge={badge}
          toNum={toNum}
        />
        </>
      )}

      {accountingTab === 'supplierDocs' && (
        <>
        <AccountingSupplierContracts API={API} companyContext={companyContext} user={user} C={C}
          suppliers={suppliers} supplierOffers={props.supplierOffers} supplyRequests={props.supplyRequests} projects={projects}/>
        <SupplierReconciliationPanel API={API} companyContext={companyContext} user={user} role={accountingRole}
          card={card} button={btnB} showPreview={showPreview}/>
        <AccountingSupplierDocumentsPanel
          companyContext={companyContext}
          user={user}
          C={C}
          card={card}
          btnG={btnG}
          btnB={btnB}
          inp={inp}
          invoices={invoices}
          supplierInvoices={supplierInvoices}
          suppliers={suppliers}
          warehouseInvoiceEstimateControl={warehouseInvoiceEstimateControl}
          fileSrc={fileSrc}
          setShowPhotoModal={setShowPhotoModal}
          refreshData={refreshData}
          matchSearch={matchSearch}
          listSearch={listSearch}
          setListSearch={setListSearch}
        />
        </>
      )}

      {accountingTab === 'payments' && (
        <AccountingPaymentsPanel
          companyContext={companyContext}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnGr={btnGr}
          matchSearch={matchSearch}
          listSearch={listSearch}
          setListSearch={setListSearch}
          projects={projects}
          toNum={toNum}
          user={user}
          refreshData={refreshData}
          setShowReimburseModal={setShowReimburseModal}
          setReportingPayment={setReportingPayment}
          ownExpenses={ownExpenses}
          manualExpenses={manualExpenses}
          projectPayments={projectPayments}
          projectPaymentInAmount={projectPaymentInAmount}
          accountablePayments={accountablePayments}
          supplierInvoices={supplierInvoices}
          interimActs={interimActs}
          expandedProject={expandedProject}
          setExpandedProject={setExpandedProject}
        />
      )}

      {accountingTab === 'contracts' && (
        <AccountingContractsPanel
          API={API}
          refreshData={refreshData}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnR={btnR}
          badge={badge}
          isFinanceRole={isFinanceRole}
          showForm={showForm}
          setShowForm={setShowForm}
          newContract={newContract}
          setNewContract={setNewContract}
          resolveContractPerformer={resolveContractPerformer}
          contractRequisitesWarning={contractRequisitesWarning}
          createContract={createContract}
          projects={projects}
          staff={staff}
          listSearch={listSearch}
          setListSearch={setListSearch}
          matchSearch={matchSearch}
          contracts={contracts}
          brigadeContracts={brigadeContracts}
          projectDocuments={projectDocuments}
          normalizePersonKey={normalizePersonKey}
          allBrigadePayments={allBrigadePayments}
          interimActs={interimActs}
          pdConsents={pdConsents}
          allBrigadeItems={allBrigadeItems}
          showPreview={showPreview}
          buildContractContent={buildContractContent}
          deleteContract={deleteContract}
          user={user}
        />
      )}

      {payrollAllowed && accountingTab === 'acts' && (
        <AccountingActsPanel
          companyContext={companyContext} user={user}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnR={btnR}
          badge={badge}
          listSearch={listSearch}
          setListSearch={setListSearch}
          matchSearch={matchSearch}
          workJournal={workJournal}
          unexpectedWorksList={unexpectedWorksList}
          isApprovedEstimateChangeStatus={isApprovedEstimateChangeStatus}
          expandedProject={expandedProject}
          setExpandedProject={setExpandedProject}
          expandedActDate={expandedActDate}
          setExpandedActDate={setExpandedActDate}
          fmtMeasure={fmtMeasure}
          showForm={showForm}
          setShowForm={setShowForm}
          isFinanceRole={isFinanceRole}
          newAct={newAct}
          setNewAct={setNewAct}
          masterProfiles={masterProfiles}
          staff={staff}
          projects={projects}
          estimatesList={estimatesList}
          createInterimAct={createInterimAct}
          interimActs={interimActs}
          showPreview={showPreview}
          buildActContent={buildActContent}
          fileSrc={fileSrc}
          uploadPhoto={uploadPhoto}
          refreshData={refreshData}
          setShowPayActModal={setShowPayActModal}
          deleteInterimAct={deleteInterimAct}
          brigadeContracts={brigadeContracts}
          buildBrigadeActContent={buildBrigadeActContent}
        />
      )}

      {payrollAllowed && accountingTab === 'performerClosing' && (
        <AccountingPerformerClosingPanel
          setShowPayActModal={setShowPayActModal}
          companyContext={companyContext}
          onOpenContractActs={() => setAccountingTab('acts')}
          C={C}
          card={card}
          inp={inp}
          btnG={btnG}
          btnB={btnB}
          tbl={tbl}
          tblH={tblH}
          tblC={tblC}
          workJournal={workJournal}
          staff={staff}
          accountablePayments={accountablePayments}
          ownExpenses={ownExpenses}
          projects={projects}
          listSearch={listSearch}
          setListSearch={setListSearch}
          matchSearch={matchSearch}
          showPreview={showPreview}
          interimActs={interimActs}
          contracts={contracts}
          refreshData={refreshData}
          btnO={btnO}
          projectPayments={projectPayments}
          user={user}
        />
      )}

      {accountingTab === 'documents' && (
        <>
        <WaybillPrintPanel API={API} companyContext={companyContext} user={user}
          card={card} button={btnB} showPreview={showPreview}/>
        <AccountingDocumentsPanel staff={staff} canSeeProfit={['директор','бухгалтер','сметчик'].includes(companyContext?.selectedCompany?.role || user?.role)}
          materialPlanPricesHidden={accountingRole === 'бухгалтер'}
          expByCategory={props.expByCategory}
          projectPaymentInAmount={projectPaymentInAmount}
          estimatesList={estimatesList}
          loadEstimateDetails={props.loadEstimateDetails}
          activeEstimatesForProject={props.activeEstimatesForProject}
          C={C}
          card={card}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          accountingDocProject={accountingDocProject}
          setAccountingDocProject={setAccountingDocProject}
          projects={projects}
          projectPayments={projectPayments}
          manualExpenses={manualExpenses}
          projectPlanDone={projectPlanDone}
          ownExpenses={ownExpenses}
          accountablePayments={accountablePayments}
          supplierInvoices={supplierInvoices}
          brigadeContracts={brigadeContracts}
          materialControlSummaryForProject={materialControlSummaryForProject}
          invoices={invoices}
          warehouseInvoiceEstimateControl={warehouseInvoiceEstimateControl}
          badge={badge}
          showPreview={showPreview}
          buildPassportContent={buildPassportContent}
          showStatement={showStatement}
          fileSrc={fileSrc}
          statementCompanyId={companyContext.mode==='company' && ['директор','бухгалтер','сметчик'].includes(accountingRole)
            && Number(companyContext.selectedCompany?.id ?? companyId)===companyId ? companyId : null}
          buildJPRContent={buildJPRContent}
          buildM29Content={buildM29Content}
          buildAOSKContent={buildAOSKContent}
          buildKS11Content={buildKS11Content}
          buildKS14Content={buildKS14Content}
          buildIGDContent={buildIGDContent}
          buildExecPackageContent={buildExecPackageContent}
          vatCompanyId={companyContext.mode==='company' && ['директор','бухгалтер'].includes(accountingRole)
            && Number(companyContext.selectedCompany?.id ?? companyId)===companyId ? companyId : null}
          vatScope={scope}
          buildVATBookContent={buildVATBookContent}
          suppliers={suppliers}
          buildM2Content={buildM2Content}
          buildM8Content={buildM8Content}
          buildMaterialRequirementContent={buildMaterialRequirementContent}
          buildSpecJournalContent={buildSpecJournalContent}
          interimActs={interimActs}
          buildActContent={buildActContent}
        />
        </>
      )}

      {payrollAllowed && accountingTab === 'salary' && (
        <AccountingSalaryPanel
          uploadPhoto={uploadPhoto}
          interimActs={interimActs}
          companyContext={companyContext}
          C={C}
          card={card}
          inp={inp}
          btnG={btnG}
          btnO={btnO}
          btnR={btnR}
          tbl={tbl}
          tblH={tblH}
          tblC={tblC}
          salaryMonth={salaryMonth}
          setSalaryMonth={setSalaryMonth}
          listSearch={listSearch}
          setListSearch={setListSearch}
          salaryEdits={salaryEdits}
          payrollExtras={payrollExtras}
          piecework={piecework}
          timesheet={timesheet}
          daysInMonth={daysInMonth}
          tools={tools}
          staff={staff}
          matchSearch={matchSearch}
          setSalaryEdit={setSalaryEdit}
          toNum={toNum}
          salaryPayments={salaryPayments}
          setSalaryPayments={setSalaryPayments}
          paySalary={paySalary}
          setPayrollExtra={setPayrollExtra}
        />
      )}

      {accountingTab === 'expenses' && (
        <AccountingExpenseReportsPanel
          isMobile={isMobile}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnR={btnR}
          staff={staff}
          projects={projects}
          newExpenseReport={newExpenseReport}
          setNewExpenseReport={setNewExpenseReport}
          refreshData={refreshData}
          expenseReports={expenseReports}
          user={user}
          badge={badge}
        />
      )}

      {auditAllowed && accountingTab === 'audit' && (
        <AccountingAuditPanel
          C={C}
          card={card}
          btnB={btnB}
          auditLog={auditLog}
          setAuditLog={setAuditLog}
          tbl={tbl}
          tblH={tblH}
          tblC={tblC}
        />
      )}
    </div>
  );
}
