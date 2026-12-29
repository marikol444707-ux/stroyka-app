import { useCallback, useState } from 'react';
import { isAccountingTabVisible } from './accountingTabs';

const FINANCE_ROLES = ['директор', 'зам_директора', 'бухгалтер'];
const positiveId = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
export const ACCOUNTING_TAB_PREFIX = 'stroyka.accountingTab:';

function preferenceScope(user, context) {
  const selected = context?.selectedCompany;
  const id = context?.selectedCompanyId;
  const role = selected?.role || user?.role;
  // Only an authoritative, active membership in one exact company may restore
  // a saved tab. Aggregated and loading contexts remain in-memory only.
  const verified = context?.mode === 'company' && context.context && !context.loading && !context.error
    && positiveId(user?.id) && positiveId(id) && selected
    && positiveId(selected.companyId) && Number(selected.companyId) === Number(id)
    && [selected.id, selected.company_id].every(value => value == null || String(value) === String(id))
    && selected.active !== false && selected.companyActive !== false
    && FINANCE_ROLES.includes(role) && selected.role === role;
  const storageKey = verified ? ACCOUNTING_TAB_PREFIX + [user.id, id, role].join(':') : null;
  const key = storageKey || ['memory', user?.id || '', context?.mode || '', id || '', role || '',
    context?.loading ? 'loading' : '', context?.error ? 'error' : ''].join(':');
  return {key, storageKey, role};
}

const permitted = (tab, role) => isAccountingTabVisible(tab, role, ['директор', 'зам_директора'].includes(role));
function readPreference(key, role) {
  if (!key) return 'summary';
  try {
    const tab = window.localStorage.getItem(key);
    // Audit is loaded explicitly by the current navigation action; do not
    // restore it without that action or reopen a sensitive audit view on reload.
    return tab !== 'audit' && permitted(tab, role) ? tab : 'summary';
  } catch (_error) {
    return 'summary';
  }
}

export function useAccountingTab(user, context) {
  const {key, storageKey, role} = preferenceScope(user, context);
  const [selection, setSelection] = useState(null);
  // A context change must not render or write a previous company's selection.
  const tab = selection?.key === key && permitted(selection.tab, role)
    ? selection.tab : readPreference(storageKey, role);
  const setTab = useCallback(next => {
    const candidate = typeof next === 'function' ? next(tab) : next;
    if (!permitted(candidate, role)) return;
    setSelection({key, tab:candidate});
    if (storageKey) {
      try {
        window.localStorage.setItem(storageKey, candidate === 'audit' ? 'summary' : candidate);
      } catch (_error) { /* navigation still works without storage */ }
    }
  }, [key, role, storageKey, tab]);
  return [tab, setTab];
}
