import {formatRuDate} from './ruDate';

// Receipt dates are calendar days. Do not reinterpret legacy labels or lose time on older records.
export function formatJournalReceiptDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return '—';
  const day = text.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}(?:$|[T ]\d{2}:\d{2})/.test(text)) return text;
  const parsed = new Date(day);
  if (!Number.isFinite(parsed.getTime()) || !parsed.toISOString().startsWith(day)) return text;
  return formatRuDate(day) + text.slice(10).replace(/^T/, ' ');
}
