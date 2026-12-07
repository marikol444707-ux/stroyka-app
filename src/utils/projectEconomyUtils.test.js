import { financeRowMatchesProject, projectExpenseCategories } from './projectEconomyUtils';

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
