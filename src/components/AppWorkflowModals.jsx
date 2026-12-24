import React from 'react';
import {
  AccountableExpenseReportModal,
  AccountablePaymentModal,
  AiChatModal,
  EstimateChatModal,
  EstimateVersionHistoryModal,
  GenerateEstimateModal,
  GeneratePricelistModal,
  ManualExpenseModal,
  OwnExpenseFormModal,
  PricelistFromEstimateModal,
  QuickActionsModal,
  ReceiveMaterialDialog,
  ReimburseModal,
  RequestKpModal,
  ScanInvoiceModal,
  ScannedInvoiceFormModal,
  SupplierInviteModal,
  SverkaModal,
} from '../app/lazyComponents';

export default function AppWorkflowModals({ ui, constants, state, actions }) {
  const {
    API,
    C,
    badge,
    btnB,
    btnG,
    btnO,
    btnR,
    card,
    darkMode,
    inp,
    isMobile,
  } = ui;
  const {
    estimatePackages,
    expenseCategories,
    roleLabels,
    supplierCategories,
    units,
  } = constants;
  const {
    companyContext,
    invoices,
    manualExpenses,
    activeEstimateFromList,
    addExpenseProject,
    aiInput,
    aiLoading,
    aiMessages,
    creatingFromEstimate,
    estimateSelectionRef,
    estimateSaveState,
    beginEstimateSave,
    estimateChatHistoryLoading,
    estimateChatInput,
    estimateChatLoading,
    estimateChatMessages,
    estimateVersions,
    estimatesList,
    expenseSubmitting,
    fileSrc,
    fromEstimateForm,
    generateForm,
    generatePricelistForm,
    generatedInviteLink,
    generating,
    generatingPricelist,
    isFinanceRole,
    isGlobalEstimateTemplate,
    newAccountable,
    newExpense,
    newInvoice,
    newManualExpense,
    newOwnExpense,
    ownExpenses,
    pricelists,
    projects,
    reportingPayment,
    requestKpLoading,
    scanningInvoice,
    selectedEstimate,
    selectedSupplierIds,
    selectedVersionsToCompare,
    showAccountableForm,
    showAiChat,
    showEstimateChat,
    showFromEstimate,
    showGenerateEstimate,
    showGeneratePricelist,
    showOwnExpenseForm,
    showPreview,
    showQuickActions,
    showReceiveDialog,
    showReimburseModal,
    showRequestKpModal,
    showScanInvoice,
    showScannedInvoiceForm,
    showSupplierInviteModal,
    showVersionHistory,
    suggestedSuppliers,
    suppliers,
    supplierInviteForm,
    supplyRequests,
    sverkaModal,
    user,
    staff,
    visibleActiveProjects,
  } = state;
  const {
    appendPhotos,
    applyEstimateActivationState,
    autoReconcileEstimateChanges,
    buildEstimateDiffContent,
    buildInvoiceContent,
    clearEstimateChatHistory,
    createSupplierInvite,
    enrichEstimateMeasurementBasis,
    estimateItemTotal,
    getProjectEstimateWorkOptions,
    getProjectWorkPackageOptions,
    loadPricelistItems,
    navigateTo,
    nextEstimateVersionFor,
    openReceiveInvoice,
    parseSupplyItems,
    queueEstimateDiffReviewTask,
    queueEstimateNormReviewTask,
    queueEstimateQualityReviewTask,
    refreshData,
    renderSupplyRequestOrigin,
    sameEstimateGroup,
    saveInvoiceNew,
    sendAiAssistantMessage,
    sendEstimateChatMessage,
    sendKpRequest,
    setActivePage,
    setAddExpenseProject,
    setAiInput,
    setAiLoading,
    setAiMessages,
    setCreatingFromEstimate,
    setEstimateChatInput,
    setEstimatesList,
    setExpenseSubmitting,
    setFromEstimateForm,
    setGenerateForm,
    setGeneratePricelistForm,
    setGeneratedInviteLink,
    setGenerating,
    setGeneratingPricelist,
    setNewTransfer,
    setNewAccountable,
    setNewExpense,
    setNewInvoice,
    setNewManualExpense,
    setNewOwnExpense,
    setReportingPayment,
    setScanningInvoice,
    setSelectedEstimate,
    setSelectedPricelist,
    setSelectedSupplierIds,
    setSelectedVersionsToCompare,
    setSelectedWarehouseProject,
    setShowAccountableForm,
    setShowAiAssistant,
    setShowAiChat,
    setShowChatPanel,
    setShowEstimateChat,
    setShowFromEstimate,
    setShowGenerateEstimate,
    setShowGeneratePricelist,
    setShowOwnExpenseForm,
    setShowPhotoModal,
    setShowQuickActions,
    setShowReceiveDialog,
    setShowReimburseModal,
    setShowRequestKpModal,
    setShowScanInvoice,
    setShowScannedInvoiceForm,
    setShowSupplierInviteModal,
    setSupplyTab,
    setShowTransferForm,
    setShowVersionHistory,
    setSverkaModal,
    setSupplierInviteForm,
    setWarehouseTab,
  } = actions;
  const receiptScope = `${companyContext?.mode || ''}:${companyContext?.selectedCompanyId || ''}:${user?.id || ''}`;
  const previousReceiptScope = React.useRef(receiptScope);
  React.useEffect(() => {
    if (previousReceiptScope.current !== receiptScope) {
      previousReceiptScope.current = receiptScope;
      setShowScanInvoice(false);
      setShowScannedInvoiceForm(false);
      setNewInvoice({items:[],photos:[],photoUrls:[],originalUrls:[]});
    }
  }, [receiptScope, setShowScanInvoice, setShowScannedInvoiceForm, setNewInvoice]);
  const openPendingDeliveries = () => {
    try { sessionStorage.setItem('stroykaOpenPendingDeliveries', '1'); } catch { /* private mode */ }
    if (typeof setSupplyTab === 'function') setSupplyTab('deliveries');
    const openSupply = typeof navigateTo === 'function' ? navigateTo : setActivePage;
    if (typeof openSupply === 'function') openSupply('supply');
  };
  const openPendingDeliveriesRef = React.useRef(openPendingDeliveries);
  openPendingDeliveriesRef.current = openPendingDeliveries;
  React.useEffect(() => {
    const openChoices = () => { if (typeof openReceiveInvoice === 'function') openReceiveInvoice(); };
    const openDeliveries = () => openPendingDeliveriesRef.current();
    window.addEventListener('stroyka:open-receive-goods', openChoices);
    window.addEventListener('stroyka:open-pending-deliveries', openDeliveries);
    return () => {
      window.removeEventListener('stroyka:open-receive-goods', openChoices);
      window.removeEventListener('stroyka:open-pending-deliveries', openDeliveries);
    };
  }, [openReceiveInvoice]);

  return (
    <React.Suspense fallback={null}>
      {sverkaModal && (
        <SverkaModal sverkaModal={sverkaModal} setSverkaModal={setSverkaModal} btnO={btnO} />
      )}

      {showAiChat && (
        <AiChatModal
          showAiChat={showAiChat}
          isMobile={isMobile}
          C={C}
          inp={inp}
          btnO={btnO}
          aiMessages={aiMessages}
          aiLoading={aiLoading}
          aiInput={aiInput}
          setAiInput={setAiInput}
          setShowAiChat={setShowAiChat}
          onSend={sendAiAssistantMessage}
        />
      )}

      {showSupplierInviteModal && (
        <SupplierInviteModal
          showSupplierInviteModal={showSupplierInviteModal}
          setShowSupplierInviteModal={setShowSupplierInviteModal}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          generatedInviteLink={generatedInviteLink}
          setGeneratedInviteLink={setGeneratedInviteLink}
          supplierInviteForm={supplierInviteForm}
          setSupplierInviteForm={setSupplierInviteForm}
          suppliers={suppliers}
          supplierCategories={supplierCategories}
          createSupplierInvite={createSupplierInvite}
        />
      )}

      {showRequestKpModal && (
        <RequestKpModal
          showRequestKpModal={showRequestKpModal}
          setShowRequestKpModal={setShowRequestKpModal}
          C={C}
          card={card}
          btnG={btnG}
          btnO={btnO}
          badge={badge}
          supplyRequests={supplyRequests}
          parseSupplyItems={parseSupplyItems}
          renderSupplyRequestOrigin={renderSupplyRequestOrigin}
          requestKpLoading={requestKpLoading}
          suggestedSuppliers={suggestedSuppliers}
          selectedSupplierIds={selectedSupplierIds}
          setSelectedSupplierIds={setSelectedSupplierIds}
          sendKpRequest={sendKpRequest}
        />
      )}

      {showReimburseModal && (
        <ReimburseModal
          key={`reimburse:${receiptScope}`}
          showReimburseModal={showReimburseModal}
          setShowReimburseModal={setShowReimburseModal}
          C={C}
          card={card}
          btnG={btnG}
          btnO={btnO}
          btnR={btnR}
          ownExpenses={ownExpenses}
          manualExpenses={manualExpenses}
          warehouseInvoices={invoices}
          staff={staff}
          roleLabels={roleLabels}
          expenseCategories={expenseCategories}
          fileSrc={fileSrc}
          setShowPhotoModal={setShowPhotoModal}
          API={API}
          loadAll={() => refreshData('reimbursements')}
        />
      )}

      {reportingPayment && (
        <AccountableExpenseReportModal
          reportingPayment={reportingPayment}
          setReportingPayment={setReportingPayment}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          projects={projects}
          expenseCategories={expenseCategories}
          newExpense={newExpense}
          setNewExpense={setNewExpense}
          appendPhotos={appendPhotos}
          fileSrc={fileSrc}
          expenseSubmitting={expenseSubmitting}
          setExpenseSubmitting={setExpenseSubmitting}
          API={API}
          user={user}
          loadAll={() => refreshData('accountable-payments')}
        />
      )}

      {addExpenseProject && (
        <ManualExpenseModal
          addExpenseProject={addExpenseProject}
          setAddExpenseProject={setAddExpenseProject}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          newManualExpense={newManualExpense}
          setNewManualExpense={setNewManualExpense}
          isFinanceRole={isFinanceRole}
          expenseCategories={expenseCategories}
          projects={projects}
          visibleActiveProjects={visibleActiveProjects}
          appendPhotos={appendPhotos}
          fileSrc={fileSrc}
          setShowPhotoModal={setShowPhotoModal}
          API={API}
          user={user}
          loadAll={() => refreshData('manual-expenses')}
        />
      )}

      {showAccountableForm && (
        <AccountablePaymentModal
          payrollAllowed={(companyContext?.selectedCompany?.role || user?.role) !== 'зам_директора'}
          showAccountableForm={showAccountableForm}
          setShowAccountableForm={setShowAccountableForm}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          projects={projects}
          staff={staff}
          newAccountable={newAccountable}
          setNewAccountable={setNewAccountable}
          API={API}
          loadAll={() => refreshData('accountable-payments')}
        />
      )}

      {showFromEstimate && (
        <PricelistFromEstimateModal
          showFromEstimate={showFromEstimate}
          setShowFromEstimate={setShowFromEstimate}
          creatingFromEstimate={creatingFromEstimate}
          setCreatingFromEstimate={setCreatingFromEstimate}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          fromEstimateForm={fromEstimateForm}
          setFromEstimateForm={setFromEstimateForm}
          estimatesList={estimatesList}
          API={API}
          loadAll={() => refreshData('pricelist-directory')}
          setSelectedPricelist={setSelectedPricelist}
          loadPricelistItems={loadPricelistItems}
        />
      )}

      {showGeneratePricelist && (
        <GeneratePricelistModal
          showGeneratePricelist={showGeneratePricelist}
          setShowGeneratePricelist={setShowGeneratePricelist}
          generatingPricelist={generatingPricelist}
          setGeneratingPricelist={setGeneratingPricelist}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          generatePricelistForm={generatePricelistForm}
          setGeneratePricelistForm={setGeneratePricelistForm}
          API={API}
          loadAll={() => refreshData('pricelist-directory')}
          setSelectedPricelist={setSelectedPricelist}
          loadPricelistItems={loadPricelistItems}
        />
      )}

      {showGenerateEstimate && (
        <GenerateEstimateModal
          showGenerateEstimate={showGenerateEstimate}
          setShowGenerateEstimate={setShowGenerateEstimate}
          generating={generating}
          setGenerating={setGenerating}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          generateForm={generateForm}
          setGenerateForm={setGenerateForm}
          projects={projects}
          pricelists={pricelists}
          estimatePackages={estimatePackages}
          nextEstimateVersionFor={nextEstimateVersionFor}
          API={API}
          enrichEstimateMeasurementBasis={enrichEstimateMeasurementBasis}
          estimatesList={estimatesList}
          setEstimatesList={setEstimatesList}
          setSelectedEstimate={setSelectedEstimate}
          activeEstimateFromList={activeEstimateFromList}
          isGlobalEstimateTemplate={isGlobalEstimateTemplate}
          sameEstimateGroup={sameEstimateGroup}
          applyEstimateActivationState={applyEstimateActivationState}
          queueEstimateDiffReviewTask={queueEstimateDiffReviewTask}
          autoReconcileEstimateChanges={autoReconcileEstimateChanges}
          queueEstimateQualityReviewTask={queueEstimateQualityReviewTask}
          queueEstimateNormReviewTask={queueEstimateNormReviewTask}
        />
      )}

      {showEstimateChat && (
        <EstimateChatModal
          showEstimateChat={showEstimateChat}
          setShowEstimateChat={setShowEstimateChat}
          selectedEstimate={selectedEstimate}
          C={C}
          card={card}
          inp={inp}
          btnG={btnG}
          btnO={btnO}
          isMobile={isMobile}
          darkMode={darkMode}
          clearEstimateChatHistory={clearEstimateChatHistory}
          estimateChatHistoryLoading={estimateChatHistoryLoading}
          estimateChatMessages={estimateChatMessages}
          estimateChatLoading={estimateChatLoading}
          estimateChatInput={estimateChatInput}
          setEstimateChatInput={setEstimateChatInput}
          sendEstimateChatMessage={sendEstimateChatMessage}
        />
      )}

      {showVersionHistory && (
        <EstimateVersionHistoryModal
          estimateSelectionRef={estimateSelectionRef}
          estimateSaveState={estimateSaveState}
          beginEstimateSave={beginEstimateSave}
          showVersionHistory={showVersionHistory}
          setShowVersionHistory={setShowVersionHistory}
          selectedEstimate={selectedEstimate}
          estimateVersions={estimateVersions}
          selectedVersionsToCompare={selectedVersionsToCompare}
          setSelectedVersionsToCompare={setSelectedVersionsToCompare}
          isMobile={isMobile}
          C={C}
          card={card}
          btnB={btnB}
          btnG={btnG}
          btnO={btnO}
          API={API}
          user={user}
          setSelectedEstimate={setSelectedEstimate}
          setEstimatesList={setEstimatesList}
          showPreview={showPreview}
          buildEstimateDiffContent={buildEstimateDiffContent}
          estimateItemTotal={estimateItemTotal}
          setShowAiChat={setShowAiChat}
          setAiMessages={setAiMessages}
          setAiLoading={setAiLoading}
        />
      )}

      {showReceiveDialog && (
        <ReceiveMaterialDialog
          showReceiveDialog={showReceiveDialog}
          setShowReceiveDialog={setShowReceiveDialog}
          setShowScanInvoice={setShowScanInvoice}
          setNewInvoice={setNewInvoice}
          onChooseDelivery={openPendingDeliveries}
          C={C}
          card={card}
          btnB={btnB}
          btnG={btnG}
        />
      )}

      {showScannedInvoiceForm && (
        <ScannedInvoiceFormModal
          companyId={companyContext?.selectedCompanyId}
          user={user}
          showScannedInvoiceForm={showScannedInvoiceForm}
          setShowScannedInvoiceForm={setShowScannedInvoiceForm}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnR={btnR}
          newInvoice={newInvoice}
          setNewInvoice={setNewInvoice}
          projects={projects}
          getProjectWorkPackageOptions={getProjectWorkPackageOptions}
          getProjectEstimateWorkOptions={getProjectEstimateWorkOptions}
          units={units}
          saveInvoiceNew={saveInvoiceNew}
        />
      )}

        <ScanInvoiceModal
          key={`scan:${receiptScope}`}
          companyId={companyContext?.selectedCompanyId}
          unifiedReceipt
          onReceiptConfirmed={refreshData}
          onOpenReceipt={id => {
            const invoice = (invoices || []).find(row => Number(row.id) === Number(id));
            if (invoice && buildInvoiceContent) showPreview(buildInvoiceContent(invoice), 'Накладная № ' + invoice.number);
            else { refreshData(); alert('Обновляем список накладных. Повторите открытие прихода.'); }
          }}
          showScanInvoice={showScanInvoice}
          setShowScanInvoice={setShowScanInvoice}
          setShowScannedInvoiceForm={setShowScannedInvoiceForm}
          C={C}
          card={card}
          btnG={btnG}
          scanningInvoice={scanningInvoice}
          setScanningInvoice={setScanningInvoice}
          API={API}
          user={user}
          newInvoice={newInvoice}
          setNewInvoice={setNewInvoice}
          projects={projects}
        />

      {showOwnExpenseForm && (
        <OwnExpenseFormModal
          key={receiptScope}
          canLinkStaff={['директор','зам_директора'].includes(companyContext?.selectedCompany?.role || user?.role)}
          showOwnExpenseForm={showOwnExpenseForm}
          setShowOwnExpenseForm={setShowOwnExpenseForm}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          projectOptions={projects}
          expenseCategories={expenseCategories}
          newOwnExpense={newOwnExpense}
          setNewOwnExpense={setNewOwnExpense}
          appendPhotos={appendPhotos}
          fileSrc={fileSrc}
          API={API}
          user={user}
          loadAll={() => refreshData('myexpenses', {afterWrite: true})}
        />
      )}

      {showQuickActions && (
        <QuickActionsModal
          showQuickActions={showQuickActions}
          setShowQuickActions={setShowQuickActions}
          C={C}
          btnG={btnG}
          user={user}
          projects={projects}
          visibleActiveProjects={visibleActiveProjects}
          openReceiveInvoice={openReceiveInvoice}
          setActivePage={setActivePage}
          setWarehouseTab={setWarehouseTab}
          navigateTo={navigateTo}
          API={API}
          setNewTransfer={setNewTransfer}
          setShowTransferForm={setShowTransferForm}
          setSelectedWarehouseProject={setSelectedWarehouseProject}
          setAddExpenseProject={setAddExpenseProject}
          setNewManualExpense={setNewManualExpense}
          setShowOwnExpenseForm={setShowOwnExpenseForm}
          setShowChatPanel={setShowChatPanel}
          setShowAiAssistant={setShowAiAssistant}
        />
      )}
    </React.Suspense>
  );
}
