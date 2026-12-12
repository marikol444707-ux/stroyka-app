import { resolveEstimatePackage } from './estimatePackage';

test('a chosen main package stays chosen when the file name mentions another trade', () => {
  expect(resolveEstimatePackage('Основная', 'Отделка фасада.xlsx', 'Штукатурка')).toBe('Основная');
});

test('an empty package is guessed from the file name', () => {
  expect(resolveEstimatePackage('', 'ВК водоснабжение.xlsx')).toBe('ВК / канализация');
});
