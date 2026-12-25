import { lifecycleWarningLines, staffIsFired } from './staffLifecycle';

test('fired cards are recognized by status or date', () => {
  expect(staffIsFired({status:'Уволен'})).toBe(true);
  expect(staffIsFired({status:'Активен', firedDate:'2026-12-01'})).toBe(true);
  expect(staffIsFired({status:'Активен'})).toBe(false);
});

test('confirmation warning lists open tools and settlements', () => {
  expect(lifecycleWarningLines({
    outstandingTools:[{inventoryNumber:'INV-3', name:'Перфоратор'}],
    hasOpenSettlements:true,
  })).toEqual([
    'Незакрытые выдачи инструмента: 1 (INV-3)',
    'Есть незакрытые взаиморасчёты. Долг и история выплат сохранятся.',
  ]);
  expect(lifecycleWarningLines({outstandingTools:[], hasOpenSettlements:false})).toEqual([]);
});
