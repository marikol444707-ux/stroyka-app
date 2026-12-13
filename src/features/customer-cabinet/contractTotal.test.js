import { customerBudgetAmount, roundedContractTotal } from './contractTotal';

const estimate = items => ({
  sections: [{ name: 'Отделка', items }],
});

test('contract total sums rows rounded to cents', () => {
  const total = roundedContractTotal([estimate([
    { name: 'Штукатурка', type: 'work', quantity: 1, priceWork: 10.6 },
    { name: 'Окраска', type: 'work', quantity: 1, priceWork: 10.6 },
  ])]);
  expect(total).toBe(21.2);
});

test('budget follows the rounded contract total, including a kopeck drift', () => {
  const rows = [estimate([
    { name: 'Договор', type: 'work', quantity: 1, priceWork: 2581705.23 },
  ])];
  const rounded = roundedContractTotal(rows);
  expect(rounded).toBe(2581705.23);
  expect(customerBudgetAmount({ budget: 0 }, rounded, 2581705.23)).toBe(2581705.23);
  expect(customerBudgetAmount({ budget: 2581705.23 }, rounded, 2581705.23)).toBe(2581705.23);
});

test('a different stored contract budget stays as entered', () => {
  expect(customerBudgetAmount({ budget: 3000000 }, 2581705, 2581705.23)).toBe(3000000);
  expect(customerBudgetAmount({ budget: 2581706 }, 2581705, 2581705.23)).toBe(2581706);
});
