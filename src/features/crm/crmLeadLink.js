export const CRM_LEAD_LINK_KEY = 'stroykaOpenCrmLead';

export const rememberCrmLeadFromLocation = (search, storage) => {
  if (!storage) return '';
  try {
    const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    const leadId = String(params.get('lead') || '');
    if (params.get('page') !== 'crm' || !/^\d+$/.test(leadId)) return '';
    storage.setItem(CRM_LEAD_LINK_KEY, leadId);
    return leadId;
  } catch {
    return '';
  }
};

export const takeRememberedCrmLead = (storage) => {
  if (!storage) return '';
  try {
    const leadId = String(storage.getItem(CRM_LEAD_LINK_KEY) || '');
    if (!/^\d+$/.test(leadId)) return '';
    storage.removeItem(CRM_LEAD_LINK_KEY);
    return leadId;
  } catch {
    return '';
  }
};

// Bell events come from a lightweight feed, not from the editable lead list.
export function crmNoticeActor(user, context, canAccess) {
  const companyId = Number(context?.selectedCompanyId);
  const member = context?.selectedCompany;
  if (!user?.id || user.supportDataSession || context?.mode !== 'company' || context.loading || context.error
      || !Number.isSafeInteger(companyId) || companyId < 1 || Number(member?.companyId) !== companyId
      || member.active === false || member.companyActive === false
      || !['директор', 'зам_директора', 'менеджер_crm'].includes(member.role)
      || !canAccess?.('crm')) return null;
  return { id: user.id, name: user.name, companyId, role: member.role };
}

export function crmNoticeTarget(notice, actor) {
  const match = /^crm:([1-9]\d*):([1-9]\d*)$/.exec(notice.id);
  if (!actor || notice.recipientUserId !== actor.id || !match
      || Number(match[1]) !== actor.companyId || !Number.isSafeInteger(Number(match[2]))) return null;
  return { recordType: 'crm_lead', id: Number(match[2]), eventId: notice.id,
    userId: actor.id, companyId: actor.companyId, role: actor.role };
}
