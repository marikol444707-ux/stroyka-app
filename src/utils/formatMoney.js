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

export const roundKopecks = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.sign(number) * Math.round((Math.abs(number) + Number.EPSILON * Math.abs(number)) * 100) / 100;
};
