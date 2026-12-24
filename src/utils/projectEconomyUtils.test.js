import { buildProjectEconomy, financeRowMatchesProject, projectExpenseCategories } from './projectEconomyUtils';

const project = { id: 8, name: 'Школа ', companyId: 7 };

test('money for the same object survives a trailing space and stays inside the company', () => {
  expect(financeRowMatchesProject({ projectName: 'Школа', companyId: 7, amount: 500000 }, project)).toBe(true);
  expect(financeRowMatchesProject({ projectName: 'Школа', companyId: 3, amount: 500000 }, project)).toBe(false);
  expect(financeRowMatchesProject({ projectId: 9, projectName: 'Школа', companyId: 7 }, project)).toBe(false);
  expect(financeRowMatchesProject({ projectId: 8, project: 'Другое', companyId: 7 }, project)).toBe(true);
});

test('expense totals use the object id and ignore another company with the same name', () => {
  const categories = projectExpenseCategories({
    project,
    projectName: project.name,
    expenseCategories: [{ id: 'other' }],
    manualExpenses: [
      { project: 'Школа', companyId: 7, amount: 100, category: 'other' },
      { project: 'Школа', companyId: 3, amount: 999, category: 'other' },
      { projectId: 8, project: 'Другое', companyId: 7, amount: 50, category: 'other' },
    ],
    accountablePayments: [
      { projectName: 'Школа', companyId: 7, spentAmount: 20 },
      { projectId: 9, projectName: 'Школа', companyId: 7, spentAmount: 80 },
    ],
  });
  expect(categories.other).toBe(150);
  expect(categories.accountable).toBe(20);
});

test('customer closing follows signed acts even when approved journal rows total 668', () => {
  const project = { id: 128, companyId: 2, name: 'Общее', signedActSummary:{count:2,total:400.63} };
  const estimate = {
    id: 9,
    sections: [{
      name: 'Работы',
      items: [
        { type: 'work', name: 'Штукатурка', unit: 'м', quantity: 100, priceWork: 24419.33, doneQuantity: 100 },
        { type: 'work', name: 'Окраска', unit: 'м', quantity: 2, priceWork: 334, doneQuantity: 0 },
      ],
    }],
  };
  const economy = buildProjectEconomy({
    project,
    projectPlanDone: () => ({ plan: 2581705, done: 2441933 }),
    activeEstimatesForProject: () => [estimate],
    workJournal: [
      { projectId: 128, companyId: 2, status: 'Подтверждено', estimateItemKey: '9:0:1', quantity: 1, customerTotal: 334 },
      { projectId: 128, companyId: 2, status: 'Подтверждено', estimateItemKey: '9:0:1', quantity: 1, customerTotal: 334 },
      { projectId: 128, companyId: 2, status: 'Отклонено', estimateItemKey: '9:0:0', quantity: 100, customerTotal: 2441933 },
    ],
  });
  expect(economy.customerClosed).toBe(400.63);
  expect(economy.customerPlan).toBe(2581705);
});

test('reimbursed 2000 personal expense stays one object cost after the payout', () => {
  const categories = projectExpenseCategories({
    project: { id: 8, companyId: 7, name: 'Школа' },
    expenseCategories: [{ id: 'other' }],
    manualExpenses: [
      { id: 21, projectId: 8, companyId: 7, amount: 2000, category: 'other', source: 'own_expense', ownExpenseId: 4 },
    ],
    projectPayments: [{
      companyId: 7, projectId: 8, amount: -2000, expenseId: 21, ownExpenseId: 4,
      note: 'Возмещение «Проезд» — Мастер',
    }],
  });
  expect(categories.other).toBe(2000);
});

test('warehouse-linked personal receipt is not a second material cost', () => {
  const categories = projectExpenseCategories({
    project: { id: 8, companyId: 7, name: 'Школа' },
    expenseCategories: [{ id: 'other' }, { id: 'materials' }],
    materialControlSummaryForProject: () => ({ suppliedSum: 3000 }),
    manualExpenses: [
      { id: 21, projectId: 8, companyId: 7, amount: 3000, category: 'other', source: 'own_expense', ownExpenseId: 4, linkedWarehouseInvoiceId: 9 },
    ],
    projectPayments: [{
      companyId: 7, projectId: 8, amount: -3000, expenseId: 21, ownExpenseId: 4,
    }],
  });
  expect(categories.materials).toBe(3000);
  expect(categories.other).toBe(0);
});

test('wagon delivery linked to a direct expense is not also kept as the hidden mirror', () => {
  const categories = projectExpenseCategories({
    project: { id: 127, companyId: 2, name: 'Анатолий фасад остров мира' },
    expenseCategories: [{ id: 'delivery' }, { id: 'other' }],
    manualExpenses: [
      { id: 15, projectId: 127, companyId: 2, amount: 15000, category: 'delivery', source: 'manual' },
      { id: 16, projectId: 127, companyId: 2, amount: 15000, category: 'other', source: 'own_expense', ownExpenseId: 4 },
    ],
    projectPayments: [{
      companyId: 2, amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор',
    }],
  });
  expect(categories.delivery).toBe(15000);
  expect(categories.other).toBe(0);
});
