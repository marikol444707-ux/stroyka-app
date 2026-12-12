import { buildComputedNotifications } from './notificationUtils';

const invoice = {
  id: 78, status: 'На утверждении', supplierName: 'Поставщик', amount: 1500,
};

test('a supplier invoice on approval notifies the director and the supply specialist', () => {
  const director = buildComputedNotifications({user: {id: 1, role: 'директор', name: 'Директор'}, supplierInvoices: [invoice]});
  const supply = buildComputedNotifications({user: {id: 2, role: 'снабженец', name: 'Снабженец'}, supplierInvoices: [invoice]});
  const accountant = buildComputedNotifications({user: {id: 3, role: 'бухгалтер', name: 'Бухгалтер'}, supplierInvoices: [invoice]});
  expect(director.some(item => item.title === 'Счёт поставщика на утверждение' && item.text.includes('Поставщик'))).toBe(true);
  expect(accountant.some(item => item.title === 'Счёт поставщика на утверждение')).toBe(true);
  expect(supply.some(item => item.title === 'Новый счёт от поставщика' && item.target === 'supply')).toBe(true);
});
