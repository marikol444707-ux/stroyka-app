import { askText } from './actionDialogs';
export function looksMasked(value) {
  return /[*…•]/.test(String(value || ''));
}

export function profileNeedsReveal(profile) {
  if (!profile) return false;
  return [
    profile.passport,
    profile.inn,
    profile.bankAccount,
    profile.passportSeries,
    profile.passportNumber,
    profile.passportIssuedBy,
    profile.passportIssuedDate,
  ].some(looksMasked);
}

export async function promptPersonalDataReason() {
  if (typeof window === 'undefined') return '';
  const reason = (await askText('Зачем нужно показать персональные данные?'));
  const text = String(reason || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length < 3) {
    window.alert('Напишите причину хотя бы из трёх символов.');
    return '';
  }
  return text.slice(0, 500);
}

async function readError(response) {
  const body = await response.json().catch(() => ({}));
  if (typeof body.detail === 'string' && body.detail) return body.detail;
  return 'Не удалось открыть персональные данные';
}

export async function revealMasterProfile(api, userId, {reason, purpose = 'reveal'} = {}) {
  const params = new URLSearchParams({reason, purpose});
  const response = await fetch(`${api}/master-profile/${userId}/reveal?${params}`);
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

export async function revealStaffCard(api, staffId, {reason, purpose = 'reveal'} = {}) {
  const params = new URLSearchParams({reason, purpose});
  const response = await fetch(`${api}/staff/${staffId}/reveal?${params}`);
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

function documentReason(purpose) {
  if (purpose === 'consent') return 'Формирование согласия на обработку персональных данных';
  if (purpose === 'export') return 'Экспорт персональных данных';
  return 'Формирование договора';
}

export async function profileForDocument(api, profile, purpose) {
  if (!profile) return profile;
  const masterProfile = profile._profile;
  const staffRow = profile._staff;
  const masterId = masterProfile?.userId;
  const directUserId = !masterProfile && !staffRow ? profile.userId : null;
  const needsMaster = Boolean(masterId && profileNeedsReveal(masterProfile));
  const needsDirect = Boolean(directUserId && profileNeedsReveal(profile));
  const needsStaff = Boolean(staffRow?.id && profileNeedsReveal(staffRow));
  if (!needsMaster && !needsDirect && !needsStaff) return profile;
  let next = {...profile};
  const reason = documentReason(purpose);
  if (needsMaster || needsDirect) {
    const revealed = await revealMasterProfile(api, masterId || directUserId, {reason, purpose});
    next = {...next, ...revealed, userId: masterId || directUserId};
  }
  if (needsStaff) {
    const staff = await revealStaffCard(api, staffRow.id, {reason, purpose});
    const passport = [staff.passportSeries, staff.passportNumber].filter(Boolean).join(' ').trim();
    if (!next.passport || looksMasked(next.passport)) next.passport = passport || next.passport;
    if (!next.inn || looksMasked(next.inn)) next.inn = staff.inn || next.inn;
    if (!next.bankAccount || looksMasked(next.bankAccount)) next.bankAccount = staff.bankAccount || next.bankAccount;
    if (!next.fullName) next.fullName = staff.name || next.fullName;
  }
  return next;
}
