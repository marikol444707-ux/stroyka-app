import React from 'react';
import { Search } from 'lucide-react';
import SupplyHeaderTabs from './SupplyHeaderTabs';
import SupplyRequestForm from './SupplyRequestForm';
import SupplyRequestsList from './SupplyRequestsList';
import SupplyClaims from '../features/supply/SupplyClaims';
import SupplyDeliveriesPanel from './SupplyDeliveriesPanel';
import SupplyCatalogPanel from './SupplyCatalogPanel';
import SupplySuppliersPanel from './SupplySuppliersPanel';
import SupplySupplierInvoicesPanel from './SupplySupplierInvoicesPanel';
import { supplyRequestSourceBucket } from '../utils/supplyUtils';
import MyParticipantTickets from '../features/participant-support/MyParticipantTickets';
import LegalTemplateConstructor from '../features/legal-templates/LegalTemplateConstructor';

export default function SupplyPage({
  onStandaloneReceipt,
  onReceiptConfirmed,
  API,
  C,
  card,
  inp,
  isMobile = false,
  tblH,
  tblC,
  btnO,
  btnG,
  btnB,
  btnGr,
  btnR,
  badge,
  user,
  companyContext,
  refreshData,
  users = [],
  isLeadership,
  isFinanceRole,
  showSupplyForm,
  setShowSupplyForm,
  showForm,
  setShowForm,
  supplyTab,
  setSupplyTab,
  supplyRequests,
  loading,
  listSearch,
  setListSearch,
  matchSearch,
  newSupplyReq,
  setNewSupplyReq,
  priceHints,
  fetchPriceHint,
  UNITS,
  projects,
  getProjectWorkPackageOptions,
  renderSupplyPlanningHint,
  createSupplyReq,
  supplyCollapsedProjects,
  setSupplyCollapsedProjects,
  parseSupplyItems,
  renderSupplyRequestOrigin,
  supplyRequestOrigin,
  supplyExpandedId,
  setSupplyExpandedId,
  confirmSupplyAsProrab,
  approveSupplyAsDirector,
  openRequestKpModal,
  loadSupplyStockCheck,
  setSupplyRejectId,
  supplyRejectId,
  supplyRejectReason,
  setSupplyRejectReason,
  rejectSupply,
  cancelSupply,
  supplyStockCheck,
  askSupplyAi,
  supplyAiLoading,
  supplyAiText,
  supplierOffers,
  compareResultByReq,
  compareLoadingReqId,
  runCompareKp,
  suppliers,
  fileSrc,
  parseOfferItems,
  selectSupplierOffer,
  rejectSupplierOffer,
  withdrawSupplierOffer,
  supplierInvoices,
  newSupplierInvoice,
  setNewSupplierInvoice,
  expandedProject,
  setExpandedProject,
  loadAll,
  toNum,
  supplierCategories,
  editingItem,
  setEditingItem,
  newSupplier,
  setNewSupplier,
  saveSupplier,
  deleteSupplier,
  setSupplierInviteForm,
  setGeneratedInviteLink,
  setShowSupplierInviteModal,
  supplierCatalog,
  supplyClaims,
  supplyDeliveries,
  receivingDeliveryId,
  setReceivingDeliveryId,
  receiveForm,
  setReceiveForm,
  deliveryAiLoadingId,
  setDeliveryAiLoadingId,
  deliveryAiResultById,
  setDeliveryAiResultById,
  runDeliveryAiCheck,
  receiveSupplyDelivery,
  invoices,
  showPreview,
  buildInvoiceContent,
  uploadPhoto,
}) {
  const currentUser = user || {};
  const role = currentUser.role || '';
  const isLeadershipUser = typeof isLeadership === 'function' ? isLeadership() : Boolean(isLeadership);
  const isFinanceUser = typeof isFinanceRole === 'function' ? isFinanceRole() : Boolean(isFinanceRole);
  const canCreate = ['мастер', 'субподрядчик', 'бригадир', 'прораб', 'директор', 'зам_директора', 'кладовщик', 'снабженец'].includes(role);
  const canConfirmProrab = ['прораб', 'главный_инженер', 'снабженец'].includes(role) || isLeadershipUser;
  const canApprove = canConfirmProrab;
  const canChooseOffer = isLeadershipUser || role === 'снабженец';
  const canViewSuppliers = ['директор', 'зам_директора', 'прораб', 'кладовщик', 'снабженец', 'бухгалтер'].includes(role);
  const canViewDeliveries = ['директор', 'зам_директора', 'прораб', 'кладовщик', 'снабженец', 'бухгалтер', 'главный_инженер'].includes(role);
  const [supplierLinkFocus, setSupplierLinkFocus] = React.useState(null);
  const requestSearch = React.useRef(null);
  const [supplySourceFilter, setSupplySourceFilter] = React.useState('all');

  let tabs = [];
  if (['мастер','субподрядчик','бригадир'].includes(role)) {
    tabs = [{ id: 'mine', label: '📋 Мои заявки' }];
  } else if (role === 'прораб') {
    tabs = [
      { id: 'inbox', label: '⏳ Ждут подтверждения' },
      { id: 'all', label: '📋 Все заявки' },
      { id: 'deliveries', label: '🚚 Поставки' },
      { id: 'suppliers', label: '🏢 Поставщики' },
      { id: 'catalog', label: '📦 Каталоги' },
    ];
  } else if (role === 'бухгалтер') {
    tabs = [
      { id: 'invoices', label: '💳 Счета' },
      { id: 'all', label: '📋 Все заявки' },
      { id: 'deliveries', label: '🚚 Поставки' },
      { id: 'suppliers', label: '🏢 Поставщики' },
      { id: 'catalog', label: '📦 Каталоги' },
    ];
  } else if (role === 'главный_инженер') {
    tabs = [
      { id: 'all', label: '📋 Все заявки' },
      { id: 'deliveries', label: '🚚 Поставки' },
    ];
  } else if (isLeadershipUser) {
    tabs = [
      { id: 'inbox', label: '⏳ На утверждение' },
      { id: 'all', label: '📋 Все заявки' },
      { id: 'deliveries', label: '🚚 Поставки' },
      { id: 'invoices', label: '💳 Счета' },
      { id: 'suppliers', label: '🏢 Поставщики' },
      { id: 'catalog', label: '📦 Каталоги' },
    ];
  } else {
    tabs = [
      { id: 'approved', label: '✅ Утверждённые' },
      { id: 'all', label: '📋 Все' },
      { id: 'deliveries', label: '🚚 Поставки' },
      { id: 'invoices', label: '💳 Счета' },
      { id: 'suppliers', label: '🏢 Поставщики' },
      { id: 'catalog', label: '📦 Каталоги' },
    ];
  }

  if ((companyContext?.selectedCompany?.role || role) === 'кладовщик') {
    tabs = tabs.filter(tab => !['invoices','catalog'].includes(tab.id));
  }
  if (!canViewSuppliers) tabs = tabs.filter(tab => tab.id !== 'suppliers');
  if (!canViewDeliveries) tabs = tabs.filter(tab => tab.id !== 'deliveries');

  const openSupplierLinkFromDiagnostics = React.useCallback((action = {}) => {
    if (!canViewSuppliers) return;
    setSupplyTab('suppliers');
    setShowForm(false);
    const searchHint = action.supplierName || action.email || '';
    if (searchHint) setListSearch(searchHint);
    setSupplierLinkFocus({
      ...action,
      companyId: companyContext?.selectedCompanyId,
      nonce: Date.now(),
    });
  }, [canViewSuppliers, setListSearch, setShowForm, setSupplyTab, companyContext?.selectedCompanyId]);

  let list = supplyRequests || [];
  const curTab = tabs.some(tab => tab.id === supplyTab)
    ? supplyTab
    : (supplyTab === 'inbox' && !tabs.some(tab => tab.id === 'inbox') && tabs.some(tab => tab.id === 'all')
      ? 'all'
      : tabs[0].id);
  if (['мастер','субподрядчик','бригадир'].includes(role)) {
    list = list.filter(request => request.createdBy === currentUser.name || request.requestedById === currentUser.id);
  } else if (role === 'прораб') {
    if (curTab === 'inbox') list = list.filter(request => request.status === 'Новая');
  } else if (isLeadershipUser) {
    if (curTab === 'inbox') list = list.filter(
      request => request.status === 'Подтверждена прорабом' || request.status === 'Новая'
    );
  } else if (curTab === 'approved') {
    list = list.filter(request => request.status === 'Утверждена');
  }

  const roleScopedList = list;
  const sourceCounts = roleScopedList.reduce((acc, request) => {
    const bucket = supplyRequestSourceBucket(request);
    acc[bucket] = (acc[bucket] || 0) + 1;
    acc.all += 1;
    return acc;
  }, { all: 0, estimate: 0, manual: 0, review: 0 });
  const sourceOptions = [
    { id: 'all', label: 'Все' },
    { id: 'estimate', label: 'Из сметы' },
    { id: 'manual', label: 'Вручную' },
    { id: 'review', label: 'Проверка' },
  ];
  if (supplySourceFilter !== 'all') {
    list = list.filter(request => request.id === supplyExpandedId || supplyRequestSourceBucket(request) === supplySourceFilter);
  }
  list = list.filter(request => matchSearch(listSearch, request.materialName, request.project, request.createdBy));

  const isRequestsTab = !['catalog', 'invoices', 'suppliers', 'deliveries'].includes(curTab);
  const filtered = !loading && list.length < roleScopedList.length;
  const resetRequestFilters = () => {
    setSupplySourceFilter('all');
    setListSearch('');
    requestSearch.current?.focus();
  };

  const statusColors = (status) => {
    if (status === 'Утверждена') return [C.success, C.successLight, C.successBorder];
    if (status === 'Подтверждена прорабом') {
      return [C.info || C.accent, C.infoLight || C.accentLight, C.infoBorder || C.accentBorder || C.border];
    }
    if (status === 'Отклонена') return [C.danger, C.dangerLight, C.dangerBorder];
    if (status === 'Отменена') return [C.textMuted, C.bg, C.border];
    return [C.warning, C.warningLight, C.warningBorder];
  };

  return (
    <div>
      <SupplyHeaderTabs
        C={C}
        btnO={btnO}
        btnG={btnG}
        role={role}
        isLeadership={isLeadershipUser}
        canCreate={canCreate}
        curTab={curTab}
        tabs={tabs}
        showSupplyForm={showSupplyForm}
        setShowSupplyForm={setShowSupplyForm}
        setSupplyTab={setSupplyTab}
        setShowForm={setShowForm}
      />

      {curTab === 'invoices' && (
        <SupplySupplierInvoicesPanel
          companyContext={companyContext}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnGr={btnGr}
          btnR={btnR}
          badge={badge}
          user={user}
          users={users}
          suppliers={suppliers}
          projects={projects}
          supplierInvoices={supplierInvoices}
          supplyDeliveries={canViewDeliveries ? supplyDeliveries : undefined}
          supplyRequests={supplyRequests}
          supplierOffers={supplierOffers}
          newSupplierInvoice={newSupplierInvoice}
          setNewSupplierInvoice={setNewSupplierInvoice}
          listSearch={listSearch}
          setListSearch={setListSearch}
          expandedProject={expandedProject}
          setExpandedProject={setExpandedProject}
          canPay={isFinanceUser}
          deliveryPlanning={{requests:supplyRequests, offers:supplierOffers, deliveries:supplyDeliveries, showPreview}}
          matchSearch={matchSearch}
          loadAll={loadAll}
          toNum={toNum}
        />
      )}

      {curTab === 'suppliers' && (
        <>
        {process.env.REACT_APP_PARTICIPANT_SUPPORT_ENABLED==='1' && companyContext?.mode==='company' && ['директор','зам_директора'].includes(user?.role) && <MyParticipantTickets key={companyContext.selectedCompanyId} API={API} companyId={companyContext.selectedCompanyId} C={C} btnG={btnG}/>}
        <SupplySuppliersPanel
          key={String(companyContext?.mode || 'legacy') + ':' + String(companyContext?.selectedCompanyId || '')}
          companyId={companyContext?.mode === 'company' ? companyContext.selectedCompanyId : undefined}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnGr={btnGr}
          btnR={btnR}
          user={user}
          suppliers={suppliers}
          supplierCategories={supplierCategories}
          showForm={showForm}
          setShowForm={setShowForm}
          editingItem={editingItem}
          setEditingItem={setEditingItem}
          newSupplier={newSupplier}
          setNewSupplier={setNewSupplier}
          saveSupplier={saveSupplier}
          deleteSupplier={deleteSupplier}
          listSearch={listSearch}
          setListSearch={setListSearch}
          matchSearch={matchSearch}
          setSupplierInviteForm={setSupplierInviteForm}
          setGeneratedInviteLink={setGeneratedInviteLink}
          setShowSupplierInviteModal={setShowSupplierInviteModal}
          loadAll={loadAll}
          supplierInvoices={supplierInvoices}
          supplierOffers={supplierOffers}
          supplyDeliveries={supplyDeliveries}
          invoices={invoices}
          supplierCatalog={supplierCatalog}
          fileSrc={fileSrc}
          uploadPhoto={uploadPhoto}
          supplierLinkFocus={supplierLinkFocus}
        />
        </>
      )}

      {curTab === 'catalog' && (
        <SupplyCatalogPanel
          C={C}
          card={card}
          inp={inp}
          tblH={tblH}
          tblC={tblC}
          badge={badge}
          supplierCatalog={supplierCatalog}
          listSearch={listSearch}
          setListSearch={setListSearch}
        />
      )}

      {curTab === 'deliveries' && (<>
        <SupplyClaims supplyClaims={supplyClaims} API={API} C={C} user={user} companyContext={companyContext} onChanged={loadAll} />
        <SupplyDeliveriesPanel
          companyId={companyContext?.selectedCompanyId}
          onStandaloneReceipt={onStandaloneReceipt}
          onReceiptConfirmed={onReceiptConfirmed}
          user={user}
          projects={projects}
          key={`${companyContext?.mode}:${companyContext?.selectedCompanyId}:${user?.id}`}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnGr={btnGr}
          badge={badge}
          role={role}
          supplyClaims={supplyClaims}
          supplyDeliveries={supplyDeliveries}
          receivingDeliveryId={receivingDeliveryId}
          setReceivingDeliveryId={setReceivingDeliveryId}
          receiveForm={receiveForm}
          setReceiveForm={setReceiveForm}
          deliveryAiLoadingId={deliveryAiLoadingId}
          setDeliveryAiLoadingId={setDeliveryAiLoadingId}
          deliveryAiResultById={deliveryAiResultById}
          setDeliveryAiResultById={setDeliveryAiResultById}
          runDeliveryAiCheck={runDeliveryAiCheck}
          receiveSupplyDelivery={receiveSupplyDelivery}
          invoices={invoices}
          showPreview={showPreview}
          buildInvoiceContent={buildInvoiceContent}
          uploadPhoto={uploadPhoto}
        />
      </>)}

      {isRequestsTab && showSupplyForm && (
        <SupplyRequestForm
          API={API} companyContext={companyContext} user={user}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnR={btnR}
          role={role}
          isLeadership={isLeadershipUser}
          newSupplyReq={newSupplyReq}
          setNewSupplyReq={setNewSupplyReq}
          priceHints={priceHints}
          fetchPriceHint={fetchPriceHint}
          UNITS={UNITS}
          projects={projects}
          getProjectWorkPackageOptions={getProjectWorkPackageOptions}
          renderSupplyPlanningHint={renderSupplyPlanningHint}
          createSupplyReq={createSupplyReq}
          setShowSupplyForm={setShowSupplyForm}
        />
      )}

      {isRequestsTab && (
        <div className="section-actions" style={{ display: 'flex', gap: '7px', flexWrap: 'wrap', marginBottom: '10px' }}>
          {sourceOptions.map(option => {
            const active = supplySourceFilter === option.id;
            const count = sourceCounts[option.id] || 0;
            return (
              <button
                key={option.id}
                onClick={() => setSupplySourceFilter(option.id)}
                aria-pressed={active}
                style={{
                  padding: '7px 11px', minHeight:44,
                  borderRadius: '8px',
                  border: '1.5px solid ' + (active ? C.accent : C.border),
                  backgroundColor: active ? C.accentLight : C.bg,
                  color: active ? C.accent : C.textSec,
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {option.label} <span style={{ color: active ? C.accent : C.textMuted }}>{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {isRequestsTab && (
        <div style={{ position: 'relative', marginBottom: '12px' }}>
          <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: C.textMuted }} />
          <input
            ref={requestSearch}
            aria-label="Поиск по материалу, объекту, автору" placeholder="Материал, объект или автор"
            value={listSearch}
            onChange={e => setListSearch(e.target.value)}
            style={{ ...inp, marginBottom: 0, paddingLeft: '32px', minHeight:44, fontSize:16, outline:'revert', outlineOffset:2 }}
          />
        </div>
      )}

      {isRequestsTab && filtered && (
        <div style={{ display:'flex', flexWrap:'wrap', alignItems:'center', gap:8, marginBottom:12 }}>
          <span role="status" style={{ color:C.textSec, fontSize:14 }}>
            {list.length ? 'Найдено ' + list.length + ' из ' + roleScopedList.length : 'Нет совпадений. Измените поиск или источник.'}
          </span>
          <button type="button" onClick={resetRequestFilters} style={{ ...btnG, minHeight:44 }}>
            Сбросить фильтры заявок
          </button>
        </div>
      )}

      {isRequestsTab && (!filtered || list.length > 0) && (
        <SupplyRequestsList loading={loading}
          API={API}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          btnGr={btnGr}
          btnR={btnR}
          badge={badge}
          list={list}
          isMobile={isMobile}
          user={user}
          companyContext={companyContext}
          refreshData={refreshData}
          projects={projects}
          statusColors={statusColors}
          supplyCollapsedProjects={supplyCollapsedProjects}
          setSupplyCollapsedProjects={setSupplyCollapsedProjects}
          parseSupplyItems={parseSupplyItems}
          renderSupplyRequestOrigin={renderSupplyRequestOrigin}
          supplyRequestOrigin={supplyRequestOrigin}
          supplyExpandedId={supplyExpandedId}
          setSupplyExpandedId={setSupplyExpandedId}
          canConfirmProrab={canConfirmProrab}
          canApprove={canApprove}
          canChooseOffer={canChooseOffer}
          confirmSupplyAsProrab={confirmSupplyAsProrab}
          approveSupplyAsDirector={approveSupplyAsDirector}
          openRequestKpModal={openRequestKpModal}
          loadSupplyStockCheck={loadSupplyStockCheck}
          setSupplyRejectId={setSupplyRejectId}
          supplyRejectId={supplyRejectId}
          supplyRejectReason={supplyRejectReason}
          setSupplyRejectReason={setSupplyRejectReason}
          rejectSupply={rejectSupply}
          cancelSupply={cancelSupply}
          supplyStockCheck={supplyStockCheck}
          askSupplyAi={askSupplyAi}
          supplyAiLoading={supplyAiLoading}
          supplyAiText={supplyAiText}
          supplierOffers={supplierOffers}
          compareResultByReq={compareResultByReq}
          compareLoadingReqId={compareLoadingReqId}
          runCompareKp={runCompareKp}
          suppliers={suppliers}
          fileSrc={fileSrc}
          parseOfferItems={parseOfferItems}
          selectSupplierOffer={selectSupplierOffer}
          rejectSupplierOffer={rejectSupplierOffer}
          withdrawSupplierOffer={withdrawSupplierOffer}
          onOpenSupplierLink={openSupplierLinkFromDiagnostics}
        />
      )}
      {['директор', 'зам_директора', 'бухгалтер'].includes(role) && (
        <LegalTemplateConstructor
          API={API}
          user={user}
          projects={projects}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnB={btnB}
          showPreview={showPreview}
          uploadPhoto={uploadPhoto}
          startOpen={false}
        />
      )}
    </div>
  );
}
