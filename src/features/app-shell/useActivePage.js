import { useCallback, useLayoutEffect, useState } from 'react';
import { ROLES } from '../../constants/roles';

export const ACTIVE_PAGE_PREFIX = 'stroyka.activePage:';
const positiveId = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
const canOpenAccounting = role => Array.isArray(ROLES[role]) && ROLES[role].includes('accounting');

function preferenceKey(user, context) {
  const member = context?.selectedCompany;
  const id = context?.selectedCompanyId;
  // This is a navigation preference, not an access grant. Match both the
  // shell's role and the server-confirmed role in one exact active company.
  if (!positiveId(user?.id) || user?.supportDataSession || !canOpenAccounting(user?.role)
      || context?.mode !== 'company' || !context.context || context.loading || context.error
      || !positiveId(id) || !positiveId(member?.companyId)
      || Number(member.companyId) !== Number(id)
      || ![member.id, member.company_id].every(value => value == null || String(value) === String(id))
      || member.active === false || member.companyActive === false || !canOpenAccounting(member.role)) return null;
  return ACTIVE_PAGE_PREFIX + [user.id, id, user.role, member.role].join(':');
}

function restoredPage(key) {
  if (!key) return 'dashboard';
  try {
    const params = new URLSearchParams(window.location.search);
    // App bootstrap owns direct navigation and MAX quick actions.
    if (params.has('page') || params.has('quickAction')) return 'dashboard';
    return window.sessionStorage.getItem(key) === 'accounting' ? 'accounting' : 'dashboard';
  } catch (_error) {
    return 'dashboard';
  }
}

export function useActivePage(user, context) {
  const actor = user ? [user.id, user.role, user.supportDataSession ? 'support' : 'normal'].join(':') : '';
  const key = preferenceKey(user, context);
  const pendingCompany = !key && positiveId(user?.id) && canOpenAccounting(user?.role)
    && !user?.supportDataSession && context?.mode === 'company' && !context.error
    && (context.loading || !context.context)
    ? (positiveId(context.selectedCompanyId) ? String(context.selectedCompanyId) : '') : null;
  const [selection, setSelection] = useState(null);
  // Don't keep a previous login's in-memory selection (including A→B→A).
  if (selection && selection.actor !== actor) setSelection(null);
  const explicit = selection?.actor === actor;
  const page = explicit ? selection.page : restoredPage(key);

  const setPage = useCallback(next => {
    setSelection(previous => {
      const current = previous?.actor === actor ? previous.page : restoredPage(key);
      const candidate = typeof next === 'function' ? next(current) : next;
      // Preserve the ordinary navigation state and remember only the
      // accounting section, never a document, object, audit or form.
      return {actor, key, pendingCompany, page:candidate};
    });
  }, [actor, key, pendingCompany]);

  useLayoutEffect(() => {
    if (!explicit) return;
    if (selection.pendingCompany !== null && pendingCompany === null) {
      // A direct link may navigate before the first membership response.
      // Bind it once to the verified company, never to a different known id.
      const canBind = key && (!selection.pendingCompany ||
        selection.pendingCompany === String(context?.selectedCompanyId));
      setSelection(previous => previous === selection
        ? {...previous, key:canBind ? key : null, pendingCompany:null} : previous);
      return;
    }
    if (!key || selection.key !== key) return;
    try {
      if (selection.page === 'accounting') window.sessionStorage.setItem(key, 'accounting');
      else window.sessionStorage.removeItem(key);
    } catch (_error) { /* navigation still works without browser storage */ }
  }, [key, explicit, selection, pendingCompany, context?.selectedCompanyId]);

  return [page, setPage];
}
