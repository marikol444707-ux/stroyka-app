const moneyFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoney(value) {
  const number = Number(value);
  const safe = Number.isFinite(number) ? number : 0;
  return moneyFormat.format(safe).replace(/[\u00a0\u202f]/g, ' ');
}

export function formatRub(value) {
  return formatMoney(value) + ' ₽';
}
