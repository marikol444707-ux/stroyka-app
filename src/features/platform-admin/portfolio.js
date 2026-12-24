// Portfolio presentation over the existing company registry. No second registry or billing state.
export const PAGE_SIZE = 12;
export const AI_LABELS = {enabled:'Разрешён', disabled:'Отключён', unknown:'Нет сведений'};
export const isCommercial = company => Number(company.id) !== 1 && !company.is_demo;
export const accountKey = company => Number(company.platform_account_id) > 0
  ? String(company.platform_account_id) : 'unassigned';
export const billingLabel = company => {
  if (company.active === false) return 'Отключена';
  if (company.payment_access?.loginDisabled === true) return 'Вход отключён';
  if (company.payment_access?.readOnly === true) return 'Только просмотр';
  return company.billing_state?.label || 'Уточнить';
};
export const needsAttention = company => company.active !== true
  || company.payment_access?.loginDisabled === true || company.payment_access?.readOnly === true
  || !company.billing_state?.label || ['danger','warning'].includes(company.billing_state?.level)
  || accountKey(company) === 'unassigned';

export function getPortfolio(companies, {query='',account='all',filter='all'}={}) {
  const commercial = companies.filter(isCommercial);
  const accounts = new Map();
  for (const company of commercial) {
    const key = accountKey(company);
    if (!accounts.has(key)) accounts.set(key, {
      key, label:key==='unassigned' ? 'Без клиентского аккаунта'
        : `${company.platform_account_name || 'Клиент'} · ID ${key}`,
    });
  }
  const text = query.trim().toLowerCase();
  const matches = companies.filter(c => {
    if (account !== 'all' && (!isCommercial(c) || accountKey(c) !== account)) return false;
    if (filter === 'attention' && (!isCommercial(c) || !needsAttention(c))) return false;
    if (filter === 'ai_enabled' && (!isCommercial(c) || c.ai_feature_state !== 'enabled')) return false;
    if (filter === 'ai_off' && (!isCommercial(c) || c.ai_feature_state === 'enabled')) return false;
    return !text || [c.name,c.short_name,c.inn,c.platform_account_name]
      .some(value => String(value || '').toLowerCase().includes(text)) || String(c.id) === text;
  });
  return {
    accounts:[...accounts.values()],
    matches,
    totals:{
      clients:[...accounts.keys()].filter(k => k !== 'unassigned').length,
      companies:commercial.length,
      attention:commercial.filter(needsAttention).length,
      aiEnabled:commercial.filter(c => c.ai_feature_state === 'enabled').length,
      aiUnknown:commercial.filter(c => !['enabled','disabled'].includes(c.ai_feature_state)).length,
    },
  };
}
