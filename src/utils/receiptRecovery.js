export function receiptRecoveryTarget(message) {
  const text = String(message || '');
  if (/«Вручную»|Ввести вручную/.test(text)) return 'manual';
  if (/«По поставке»/.test(text)) return 'delivery';
  if (/«Сканом накладной»|Сканировать накладную/.test(text)) return 'scan';
  return '';
}
