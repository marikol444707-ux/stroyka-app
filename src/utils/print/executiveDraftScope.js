import { companyTitle } from '../printDocumentShared';
import { qualityJournalOwnerId } from '../projectObjectLinksUtils';

export const executiveDraftNote = '<p style="border:1px solid #d97706;padding:8px;font-weight:700">Рабочая выгрузка — не подписана. Не подтверждает факт освидетельствования, приёмки или разрешения дальнейших работ.</p>';
export const executiveScopeWarning = '<p role="alert">Принадлежность реквизитов выбранной компании не подтверждена. Проверьте компанию перед печатью.</p>';

// Do not render a different company's profile when the source carries ownership.
export const executiveOrganization = (source, profile, fallback) => {
  const owner = qualityJournalOwnerId(source, 'companyId', 'company_id');
  const profileOwner = qualityJournalOwnerId(profile, 'companyId', 'company_id');
  const sourceHasOwner = source?.companyId != null || source?.company_id != null;
  const profileHasOwner = profile?.companyId != null || profile?.company_id != null;
  if ((sourceHasOwner && owner === null) || (profileHasOwner && (profileOwner === null || profileOwner !== owner))) return null;
  return companyTitle(profile || {}, fallback) || 'Реквизиты организации не заполнены';
};
