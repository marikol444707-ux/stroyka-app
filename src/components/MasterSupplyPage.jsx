import React from 'react';
import { Plus } from 'lucide-react';
import SupplyRequestForm from './SupplyRequestForm';
import SupplyRequestsList from './SupplyRequestsList';
import { supplyRequestListGroup } from '../utils/supplyUtils';

function stageLabel(status) {
  if (['Новая', 'Подтверждена прорабом'].includes(status)) return 'В работе';
  if (status === 'Утверждена') return 'Утверждено';
  if (status === 'Отклонена') return 'Отклонено';
  if (status === 'Отменена') return 'Отменено';
  return status || 'Без статуса';
}

function masterRequestGroup(request) {
  const group = supplyRequestListGroup(request);
  if (group.bucket !== 'review') return group;
  // Estimate warnings describe the request snapshot, not delivery progress.
  const stage = stageLabel(request.status);
  return {...group, key:group.key + '|' + stage, label:stage + ' · замечание по смете'};
}

export default function MasterSupplyPage({
  API, companyContext, getProjectWorkPackageOptions,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnR,
  badge,
  isMobile = false,
  role,
  user,
  showSupplyForm,
  setShowSupplyForm,
  supplyRequests,
  newSupplyReq,
  setNewSupplyReq,
  priceHints,
  fetchPriceHint,
  UNITS,
  masterProjectOptions,
  renderSupplyPlanningHint,
  createSupplyReq,
  parseSupplyItems,
  renderSupplyRequestOrigin,
  supplyRequestOrigin,
  cancelSupply,
  supplyCollapsedProjects,
  setSupplyCollapsedProjects,
}) {
  const myReqs = (supplyRequests || []).filter(
    request => request.createdBy === user.name || request.requestedById === user.id
  );
  const counts = new Map();
  myReqs.forEach(request => {
    const stage = stageLabel(request.status);
    counts.set(stage, (counts.get(stage) || 0) + 1);
  });

  const statusColors = (status) => {
    const stage = stageLabel(status);
    if (['Утверждено', 'Поставлено'].includes(stage)) return [C.success, C.successLight, C.successBorder];
    if (['Подтверждена прорабом', 'КП запрошены', 'В пути', 'Частично поставлено'].includes(status)) {
      return [C.info || C.accent, C.infoLight || C.accentLight, C.infoBorder || C.accentBorder || C.border];
    }
    if (['Отклонено', 'Проблема поставки'].includes(stage)) return [C.danger, C.dangerLight, C.dangerBorder];
    if (stage === 'Отменено') return [C.textMuted, C.bg, C.border];
    return [C.warning, C.warningLight, C.warningBorder];
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
        <h3 style={{ color: C.text, margin: 0, fontSize: '18px', fontWeight: '700' }}>🛒 Заявки на материалы</h3>
        <button onClick={() => setShowSupplyForm(!showSupplyForm)} style={btnO}>
          <Plus size={14} />
          {showSupplyForm ? 'Закрыть форму' : 'Новая заявка'}
        </button>
      </div>

      {counts.size > 0 && (
        <section aria-label="Статусы моих заявок" style={{ display:'grid',
          gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,140px),1fr))', gap:'10px', marginBottom:'14px' }}>
          {Array.from(counts, ([stage, count]) => {
            const [color, backgroundColor, border] = statusColors(stage);
            return (
              <div key={stage} style={{ ...card, padding:'12px', color, backgroundColor,
                border:'1.5px solid ' + border, minWidth:0, overflowWrap:'anywhere' }}>
                <p style={{ fontSize:'12px', margin:'0 0 4px', fontWeight:600 }}>{stage}</p>
                <b style={{ fontSize:'18px' }}>{count}</b>
              </div>
            );
          })}
        </section>
      )}

      {showSupplyForm && (
        <SupplyRequestForm
          API={API} companyContext={companyContext} user={user}
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnR={btnR}
          role={role}
          isLeadership={false}
          newSupplyReq={newSupplyReq}
          setNewSupplyReq={setNewSupplyReq}
          priceHints={priceHints}
          fetchPriceHint={fetchPriceHint}
          UNITS={UNITS}
          projects={masterProjectOptions}
          getProjectWorkPackageOptions={getProjectWorkPackageOptions}
          renderSupplyPlanningHint={renderSupplyPlanningHint}
          createSupplyReq={createSupplyReq}
          setShowSupplyForm={setShowSupplyForm}
        />
      )}

      {myReqs.length === 0 ? (
        <div style={{ ...card, padding: '30px', textAlign: 'center', color: C.textMuted }}>
          Заявок ещё нет. Нажмите «Новая заявка», если не хватает материала.
        </div>
      ) : (
        <SupplyRequestsList
          C={C}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
          btnR={btnR}
          badge={badge}
          list={myReqs}
          groupRequest={masterRequestGroup}
          isMobile={isMobile}
          user={user}
          statusColors={statusColors}
          supplyCollapsedProjects={supplyCollapsedProjects}
          setSupplyCollapsedProjects={setSupplyCollapsedProjects}
          parseSupplyItems={parseSupplyItems}
          renderSupplyRequestOrigin={renderSupplyRequestOrigin}
          supplyRequestOrigin={supplyRequestOrigin}
          supplyExpandedId={null}
          setSupplyExpandedId={() => {}}
          canConfirmProrab={false}
          canApprove={false}
          confirmSupplyAsProrab={() => {}}
          approveSupplyAsDirector={() => {}}
          openRequestKpModal={() => {}}
          loadSupplyStockCheck={async () => {}}
          setSupplyRejectId={() => {}}
          supplyRejectId={null}
          supplyRejectReason=""
          setSupplyRejectReason={() => {}}
          rejectSupply={() => {}}
          cancelSupply={cancelSupply}
          supplyStockCheck={null}
          askSupplyAi={async () => {}}
          supplyAiLoading={false}
          supplyAiText=""
          supplierOffers={[]}
          compareResultByReq={{}}
          compareLoadingReqId={null}
          runCompareKp={() => {}}
          suppliers={[]}
          fileSrc={(value) => value}
          parseOfferItems={() => []}
          selectSupplierOffer={() => {}}
          rejectSupplierOffer={() => {}}
          withdrawSupplierOffer={() => {}}
        />
      )}
    </div>
  );
}
