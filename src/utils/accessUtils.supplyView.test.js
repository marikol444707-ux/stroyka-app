import { canActivateEstimateForContext, canManageEstimateForContext } from '../features/estimates/estimateAccess';
import { roleFlagsForUser } from './accessUtils';

test('the chief engineer can open supply without supply mutation flags', () => {
  const flags = roleFlagsForUser({ role: 'главный_инженер' });
  expect(flags.canViewSupply).toBe(true);
  expect(flags.isSupplyRole).toBe(false);
  expect(flags.canSeeSupplierInvoices).toBe(false);
  expect(flags.isFinanceRole).toBe(false);
});

test('a foreman keeps supply and invoice visibility', () => {
  const flags = roleFlagsForUser({ role: 'прораб' });
  expect(flags.canViewSupply).toBe(true);
  expect(flags.isSupplyRole).toBe(true);
  expect(flags.canSeeSupplierInvoices).toBe(true);
});

test('activation follows the selected membership, without admin rights for estimators', () => {
  const user = {role: 'директор'};
  const ctx = role => ({mode: 'company', selectedCompany: {role}});
  expect(canActivateEstimateForContext(user, ctx('сметчик'))).toBe(true);
  expect(canManageEstimateForContext(user, ctx('сметчик'))).toBe(false);
  for (const role of ['заказчик','прораб','главный_инженер']) {
    expect(canActivateEstimateForContext(user, ctx(role))).toBe(false);
  }
});
