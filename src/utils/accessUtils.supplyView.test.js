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
