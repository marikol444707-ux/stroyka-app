import React from 'react';
import { projectIsClosed } from '../features/estimates/estimateProjectScope';
import { Plus } from 'lucide-react';
import ProjectBrigadeBudgetSummary from './ProjectBrigadeBudgetSummary';
import ProjectBrigadeCreateForm from './ProjectBrigadeCreateForm';
import ProjectBrigadesList from './ProjectBrigadesList';
import ProjectBrigadeSelectedHeader from './ProjectBrigadeSelectedHeader';
import ProjectBrigadeWorkEntryPanel from './ProjectBrigadeWorkEntryPanel';
import ProjectBrigadeBulkPricePanel from './ProjectBrigadeBulkPricePanel';
import ProjectBrigadeCalculationTable from './ProjectBrigadeCalculationTable';
import ProjectBrigadeActPaymentPanel from './ProjectBrigadeActPaymentPanel';

export default function ProjectBrigadeCalculationTab({
  companyContext, user, onChanged,
  project,
  brigadeContracts,
  smetaTotal,
  showBrigadeForm,
  setShowBrigadeForm,
  newBrigadeContract,
  setNewBrigadeContract,
  staff,
  masterProfiles = [],
  users = [],
  pricelists,
  setBrigadeContracts,
  setSelectedBrigadeContract,
  setBrigadeContractItems,
  setBrigadePayments,
  selectedBrigadeContract,
  brigadeContractItems,
  brigadePayments,
  estimatesList,
  newBrigadeItem,
  setNewBrigadeItem,
  UNITS,
  showLeadership: leadershipAllowed,
  brigadeCoef,
  setBrigadeCoef,
  showFinance: financeAllowed,
  companyRequisites,
  companyName,
  normalizeMeasure,
  toNum,
  fmtMeasure,
  userName,
  setNewBrigadePayment,
  setShowBrigadePayModal,
  deleteBrigadePayment,
  showPreview,
  uploadPhoto,
  fileSrc,
  openBrigadeContract,
  C,
  card,
  inp,
  btnO,
  btnG,
  btnB,
  btnR,
  tbl,
  tblH,
  tblC,
}) {
  const role = companyContext?.selectedCompany?.role || user?.role;
  if (['главный_инженер','зам_директора'].includes(role)) return null;
  const foreman = role === 'прораб';
  const showDocument = role === 'сметчик' && showPreview
    ? (html, title) => showPreview('<section class="brigade-export">'+html+'</section>',title)
    : showPreview;
  const locked = projectIsClosed(project) || companyContext?.selectedCompany?.readOnly === true;
  const showFinance = ['директор', 'зам_директора', 'бухгалтер'].includes(role) && financeAllowed;
  const showLeadership = !locked && role === 'директор' && leadershipAllowed;
  const canManagePayments = !locked && showFinance;
  return (
    <div>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px'}}>
        <b style={{color: C.text, fontSize: '15px', fontWeight: '700'}}>Расчёт с бригадой</b>
        {showLeadership && (
          <button onClick={() => setShowBrigadeForm(!showBrigadeForm)} style={btnO}>
            <Plus size={14}/>Новая бригада
          </button>
        )}
      </div>

      {!foreman && <ProjectBrigadeBudgetSummary
        project={project}
        projectName={project.name}
        brigadeContracts={brigadeContracts}
        smetaTotal={smetaTotal}
        C={C}
        card={card}
      />}

      {showLeadership && showBrigadeForm && (
        <ProjectBrigadeCreateForm
          companyContext={companyContext}
          user={user}
          project={project}
          brigadeContracts={brigadeContracts}
          newBrigadeContract={newBrigadeContract}
          setNewBrigadeContract={setNewBrigadeContract}
          staff={staff}
          masterProfiles={masterProfiles}
          pricelists={pricelists}
          setBrigadeContracts={setBrigadeContracts}
          setSelectedBrigadeContract={setSelectedBrigadeContract}
          openBrigadeContract={openBrigadeContract}
          setBrigadeContractItems={setBrigadeContractItems}
          setBrigadePayments={setBrigadePayments}
          setShowBrigadeForm={setShowBrigadeForm}
          card={card}
          inp={inp}
          btnO={btnO}
          btnG={btnG}
        />
      )}

      {selectedBrigadeContract ? (
        <div>
          <ProjectBrigadeSelectedHeader executionOnly={foreman} user={user} readOnly={!showLeadership} projectCity={project.city}
            projectName={project.name}
            projectId={project.id}
            selectedBrigadeContract={selectedBrigadeContract}
            setSelectedBrigadeContract={setSelectedBrigadeContract}
            brigadeContractItems={brigadeContractItems}
            brigadePayments={brigadePayments}
            showFinance={showFinance}
            setBrigadeContractItems={setBrigadeContractItems}
            setBrigadeContracts={setBrigadeContracts}
            setBrigadePayments={setBrigadePayments}
            showPreview={showDocument}
            companyRequisites={companyRequisites}
            companyName={companyName}
            staff={staff}
            masterProfiles={masterProfiles}
            users={users}
            uploadPhoto={uploadPhoto}
            C={C}
            btnG={btnG}
            btnO={btnO}
            btnB={btnB}
          />

          <ProjectBrigadeWorkEntryPanel
            project={project}
            selectedBrigadeContract={selectedBrigadeContract}
            estimatesList={estimatesList}
            newBrigadeItem={newBrigadeItem}
            setNewBrigadeItem={setNewBrigadeItem}
            setBrigadeContractItems={setBrigadeContractItems}
            UNITS={UNITS}
            C={C}
            card={card}
            inp={inp}
            btnG={btnG}
            btnO={btnO}
            showLeadership={showLeadership}
          />

          <ProjectBrigadeBulkPricePanel
            show={showLeadership}
            brigadeCoef={brigadeCoef}
            setBrigadeCoef={setBrigadeCoef}
            brigadeContractItems={brigadeContractItems}
            setBrigadeContractItems={setBrigadeContractItems}
            C={C}
            card={card}
            inp={inp}
            btnO={btnO}
            btnG={btnG}
          />

          <ProjectBrigadeCalculationTable
            readOnlyPrices={foreman || role === 'сметчик' || (locked && role === 'директор')}
            brigadeContractItems={brigadeContractItems}
            setBrigadeContractItems={setBrigadeContractItems}
            showFinance={showFinance}
            showLeadership={showLeadership}
            normalizeMeasure={normalizeMeasure}
            toNum={toNum}
            fmtMeasure={fmtMeasure}
            C={C}
            tbl={tbl}
            tblH={tblH}
            tblC={tblC}
            inp={inp}
            btnR={btnR}
          />

          {!foreman && <ProjectBrigadeActPaymentPanel
            {...{companyContext, user, onChanged}}
            project={project}
            selectedBrigadeContract={selectedBrigadeContract}
            brigadeContractItems={brigadeContractItems}
            brigadePayments={brigadePayments}
            showFinance={canManagePayments}
            readOnly={!canManagePayments}
            userName={userName}
            setNewBrigadePayment={setNewBrigadePayment}
            setShowBrigadePayModal={setShowBrigadePayModal}
            setSelectedBrigadeContract={setSelectedBrigadeContract}
            setBrigadeContracts={setBrigadeContracts}
            deleteBrigadePayment={deleteBrigadePayment}
            showPreview={showDocument}
            uploadPhoto={uploadPhoto}
            fileSrc={fileSrc}
            C={C}
            card={card}
            btnO={btnO}
            btnG={btnG}
            btnB={btnB}
            btnR={btnR}
          />}
        </div>
      ) : (
        <ProjectBrigadesList showSettlement={!foreman}
          canCancelDraft={Boolean(showLeadership || (role === 'бухгалтер' && canManagePayments))}
          project={project}
          projectName={project.name}
          brigadeContracts={brigadeContracts}
          openBrigadeContract={openBrigadeContract}
          setBrigadeContracts={setBrigadeContracts}
          C={C}
          card={card}
          btnR={btnR}
        />
      )}
    </div>
  );
}
