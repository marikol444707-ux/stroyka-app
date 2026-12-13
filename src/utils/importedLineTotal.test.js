import {estimateItemTotal} from './estimateUtils';

test('стоимость импортированной строки имеет приоритет перед вспомогательной разбивкой', () => {
  const row = {isImported: true, itemType: 'work', name: 'Работа', quantity: 1,
    lineTotal: 33.33, totalWork: 33.33, totalMaterial: 33.33};
  expect(estimateItemTotal(row)).toBe(row.lineTotal);
});
