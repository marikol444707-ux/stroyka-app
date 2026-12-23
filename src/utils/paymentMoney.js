// Match the backend money bound; parse decimal digits without rounding input.
export function paymentKopecks(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}

export const paymentLabel = kopecks => (kopecks / 100).toLocaleString('ru-RU', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

// Editable ruble fields also accept amounts copied from a Russian statement.
// Do not merge unrelated digits, e.g. "10 20" must never become 1,020 rubles.
export function readRubleInput(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim().replace(/\s*₽$/, '');
  const grouped = /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?$/.test(raw);
  const cents = paymentKopecks(grouped ? raw.replace(/[ \u00a0\u202f]/g, '') : raw);
  return cents === null ? null : cents / 100;
}

// Some ledger endpoints require decimal strings, including an explicit zero.
export function rubleInputText(value) {
  const amount = readRubleInput(value);
  return amount === null ? null : String(amount);
}
