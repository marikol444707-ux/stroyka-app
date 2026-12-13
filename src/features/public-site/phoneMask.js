/** Общая маска российских номеров для сайта и CRM. */
export function phoneMask(value) {
  const input = String(value || '');
  if (input.startsWith('+') && !input.startsWith('+7')) return input.replace(/[^+0-9]/g, '').slice(0, 16);
  const digits = input.replace(/\D/g, '');
  if (!digits) return '';
  const local = digits.replace(/^[78]/, '').slice(0, 10);
  return '+7' + (local ? ' (' + local.slice(0, 3) : '')
    + (local.length > 3 ? ') ' + local.slice(3, 6) : '')
    + (local.length > 6 ? '-' + local.slice(6, 8) : '')
    + (local.length > 8 ? '-' + local.slice(8) : '');
}
