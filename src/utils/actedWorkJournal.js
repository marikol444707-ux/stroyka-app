const safeText = value => String(value ?? '').trim();

export const parseActWorkIds = value => {
  if (Array.isArray(value)) return value.map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
  if (!safeText(value)) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(Number).filter(id => Number.isSafeInteger(id) && id > 0) : [];
  } catch {
    return String(value).split(',').map(id => Number(String(id).trim())).filter(id => Number.isSafeInteger(id) && id > 0);
  }
};

export const isDailyWorkAct = act => String(act?.sourceType || act?.source_type || '') === 'daily_work';

export const isCancelledAct = act => String(act?.status || '') === 'Аннулирован';

export const actHoldsJournalWork = act => {
  if (!act || isCancelledAct(act)) {
    const paid = Number(act?.paidAmount ?? act?.paid_amount ?? 0);
    return Boolean(act) && paid > 0;
  }
  return true;
};

export function journalActClaims(interimActs = []) {
  const claims = new Map();
  (interimActs || []).forEach(act => {
    if (!actHoldsJournalWork(act)) return;
    parseActWorkIds(act.workJournalIds ?? act.work_journal_ids).forEach(id => {
      const current = claims.get(id);
      const next = {
        actId: Number(act.id),
        daily: isDailyWorkAct(act),
        status: safeText(act.status) || 'Новый',
      };
      if (!current || (current.daily && !next.daily)) claims.set(id, next);
    });
  });
  return claims;
}

export function settlementClaimedWorkIds(interimActs = []) {
  const ids = new Set();
  journalActClaims(interimActs).forEach((claim, id) => {
    if (!claim.daily) ids.add(id);
  });
  return ids;
}

export function journalActLabel(claim) {
  if (!claim) return '';
  return claim.daily ? ('В дневном акте №' + claim.actId) : ('В акте №' + claim.actId);
}

export async function readActWriteError(response, fallback = 'Не удалось сохранить акт') {
  const data = await response.json().catch(() => ({}));
  const detail = data?.detail ?? data?.error;
  if (typeof detail === 'string' && detail.trim()) return detail.trim();
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0];
    if (typeof first === 'string' && first.trim()) return first.trim();
    if (first?.msg) return String(first.msg);
  }
  return fallback;
}
