const quantityFormat = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:6});
export function formatQuantity(value) {
  const n=Number(value);
  return Number.isFinite(n) ? quantityFormat.format(n).replace(/[\u00a0\u202f]/g,' ') : '—';
}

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

const cents = value => Math.round(Number(value || 0) * 100);

// A receipt explains the issue, only a physical return reduces the cash outflow.
export function accountableOutflow(payment) {
  return (cents(payment.amount) - cents(payment.returnedAmount)) / 100;
}

export function accountableBalance(payment) {
  return (cents(payment.amount) - cents(payment.spentAmount) - cents(payment.returnedAmount)) / 100;
}
