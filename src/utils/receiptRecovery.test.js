import { receiptRecoveryTarget } from './receiptRecovery';

test('receipt errors point at the matching receive option', () => {
  expect(receiptRecoveryTarget('Откройте «Принять товар» → «Вручную» и подтвердите количество.')).toBe('manual');
  expect(receiptRecoveryTarget('Нажмите «Принять материал» → «Ввести вручную».')).toBe('manual');
  expect(receiptRecoveryTarget('Откройте «Принять товар» → «По поставке».')).toBe('delivery');
  expect(receiptRecoveryTarget('Откройте «Принять товар» → «Сканом накладной».')).toBe('scan');
  expect(receiptRecoveryTarget('Выберите поставщика')).toBe('');
});
