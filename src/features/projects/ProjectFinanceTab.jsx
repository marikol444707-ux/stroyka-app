import React, { useState } from 'react';
import ProjectBrigadesList from '../../components/ProjectBrigadesList';
import ProjectEventsPanel from './ProjectEventsPanel';

export default function ProjectFinanceTab({
  C,
  EXPENSE_CATEGORIES,
  ProjectFinancePanel,
  accountablePayments,
  btnB,
  btnG,
  btnO,
  btnR,
  card,
  expByCategory,
  fileSrc,
  formatSignedRub,
  isFinanceRole,
  isLeadership,
  inp,
  loadAll,
  manualExpenses,
  ownExpenses,
  project,
  projectPaymentInAmount,
  projectPaymentSignedAmount,
  projectPayments,
  projectDocuments,
  setAddExpenseProject,
  setNewAccountable,
  setNewManualExpense,
  setShowAccountableForm,
  setShowBalanceDetails,
  setShowPhotoModal,
  showBalanceDetails,
  user,
  role,
  brigadeContracts = [],
  openBrigadeContract,
  setBrigadeContracts,
}) {
  const [view, setView] = useState('finance');
  const activeRole = role || user?.role || '';
  if (activeRole === 'сметчик') {
    return (
      <section aria-label="Расчёт с бригадой">
        <b>Расчёт с бригадой</b>
        <p>Начислено и оплачено бригадам. Маржа, поступления заказчика и расходы объекта сметчику не показываются.</p>
        <ProjectBrigadesList
          showSettlement
          project={project}
          brigadeContracts={brigadeContracts}
          openBrigadeContract={openBrigadeContract}
          setBrigadeContracts={setBrigadeContracts || (() => {})}
          C={C}
          card={card}
          btnR={btnR}
        />
      </section>
    );
  }
  if (!isFinanceRole) return <p role="status">Финансы объекта доступны руководителю и бухгалтеру.</p>;

  return (
    <div>
      <div style={{alignItems:'center',display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12}}>
        <button onClick={() => setView('finance')} style={{...btnG, opacity: view === 'finance' ? 1 : 0.68}}>Финансы</button>
        <button onClick={() => setView('events')} style={{...btnG, opacity: view === 'events' ? 1 : 0.68}}>События объекта</button>
      </div>
      {view === 'finance' && <ProjectFinancePanel
        C={C}
        accountablePayments={accountablePayments}
        btnB={btnB}
        btnG={btnG}
        btnO={btnO}
        btnR={btnR}
        canAddExpense={isFinanceRole || user.role === 'прораб'}
        card={card}
        expByCategory={expByCategory}
        expenseCategories={EXPENSE_CATEGORIES}
        fileSrc={fileSrc}
        formatSignedRub={formatSignedRub}
        inp={inp}
        loadAll={loadAll}
        manualExpenses={manualExpenses}
        ownExpenses={ownExpenses}
        project={project}
        projectName={project.name}
        projectPaymentInAmount={projectPaymentInAmount}
        projectPaymentSignedAmount={projectPaymentSignedAmount}
        projectPayments={projectPayments}
        projectDocuments={projectDocuments}
        setAddExpenseProject={setAddExpenseProject}
        setNewAccountable={setNewAccountable}
        setNewManualExpense={setNewManualExpense}
        setShowAccountableForm={setShowAccountableForm}
        setShowBalanceDetails={setShowBalanceDetails}
        setShowPhotoModal={setShowPhotoModal}
        showBalanceDetails={showBalanceDetails}
        showProfit={isLeadership}
        user={user}
      />}
      {view === 'events' && <ProjectEventsPanel
        C={C}
        card={card}
        btnG={btnG}
        fileSrc={fileSrc}
        projectName={project.name}
        setShowPhotoModal={setShowPhotoModal}
      />}
    </div>
  );
}
