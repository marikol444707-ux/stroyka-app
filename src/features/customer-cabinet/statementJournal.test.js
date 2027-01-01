import { customerSettlementJournal } from './statementJournal';

test('statement previews use only signed settlement acts', () => {
  const rows = customerSettlementJournal([
    { id: 1, settlementActStatus: 'Подписан' },
    { id: 2, settlementActStatus: 'Оплачен' },
    { id: 3, settlementActStatus: 'Не подписан' },
    { id: 4, settlementActStatus: 'Новый' },
  ]);
  expect(rows.map(row => row.id)).toEqual([1, 2]);
});

test('legacy fixtures without settlement status remain compatible', () => {
  expect(customerSettlementJournal([{ id: 9 }])).toEqual([{ id: 9 }]);
});
