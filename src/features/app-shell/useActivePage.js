import { useCallback, useLayoutEffect, useState } from 'react';
import { ROLES } from '../../constants/roles';

export const ACTIVE_PAGE_PREFIX = 'stroyka.activePage:';
const positiveId = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
// Only top-level workspace screens. Cabinet entry routes, record links,
// modals and form/command identifiers are intentionally absent.
const MAIN_PAGES = new Set([
  'projects','assignments','clients','warehouse','pricelists','supply','accounting',
  'analytics','personnel','users','crm','site','activitylog','companychat',
  'estimates','settings','myexpenses','weather','works','materials','history','documents',
]);
const rolePages = role => Object.prototype.hasOwnProperty.call(ROLES, role) ? ROLES[role] : [];
const hasWorkspacePage = role => rolePages(role).some(page => MAIN_PAGES.has(page));
const permittedPage = (page, actorRole, companyRole) => MAIN_PAGES.has(page)
  && rolePages(actorRole).includes(page) && rolePages(companyRole).includes(page);

function preferenceKey(user, context) {
  const member = context?.selectedCompany;
  const id = context?.selectedCompanyId;
  // This is a navigation preference, not an access grant. Match both the
  // shell's role and the server-confirmed role in one exact active company.
  if (!positiveId(user?.id) || user?.supportDataSession || !hasWorkspacePage(user?.role)
      || context?.mode !== 'company' || !context.context || context.loading || context.error
      || !positiveId(id) || !positiveId(member?.companyId)
      || Number(member.companyId) !== Number(id)
      || ![member.id, member.company_id].every(value => value == null || String(value) === String(id))
      || member.active === false || member.companyActive === false || !hasWorkspacePage(member.role)) return null;
  return ACTIVE_PAGE_PREFIX + [user.id, id, user.role, member.role].join(':');
}

function hasDirectNavigation() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.has('page') || params.has('quickAction');
  } catch (_error) { return false; }
}

function restoredPage(key, actorRole, companyRole) {
  if (!key) return 'dashboard';
  try {
    // App bootstrap owns direct navigation and MAX quick actions.
    if (hasDirectNavigation()) return 'dashboard';
    const page = window.sessionStorage.getItem(key);
    return permittedPage(page, actorRole, companyRole) ? page : 'dashboard';
  } catch (_error) {
    return 'dashboard';
  }
}

export function useActivePage(user, context) {
  const actor = user ? [user.id, user.role, user.supportDataSession ? 'support' : 'normal'].join(':') : '';
  const key = preferenceKey(user, context);
  const actorRole = user?.role;
  const companyRole = context?.selectedCompany?.role;
  const pendingCompany = !key && positiveId(user?.id) && hasWorkspacePage(user?.role)
    && !user?.supportDataSession && context?.mode === 'company' && !context.error
    && (context.loading || !context.context)
    ? (positiveId(context.selectedCompanyId) ? String(context.selectedCompanyId) : '') : null;
  const [selection, setSelection] = useState(null);
  // Don't keep a previous login's in-memory selection (including A→B→A).
  if (selection && selection.actor !== actor) setSelection(null);
  const explicit = selection?.actor === actor;
  const fromOtherVerifiedScope = explicit && selection.key && key && selection.key !== key;
  const page = explicit
    ? (fromOtherVerifiedScope && selection.page !== 'dashboard'
      && !permittedPage(selection.page, actorRole, companyRole) ? 'dashboard' : selection.page)
    : restoredPage(key, actorRole, companyRole);

  const setPage = useCallback(next => {
    const fromLink = hasDirectNavigation();
    setSelection(previous => {
      const current = previous?.actor === actor
        ? (previous.key && key && previous.key !== key && previous.page !== 'dashboard'
          && !permittedPage(previous.page, actorRole, companyRole) ? 'dashboard' : previous.page)
        : restoredPage(key, actorRole, companyRole);
      const candidate = typeof next === 'function' ? next(current) : next;
      // Preserve the ordinary navigation state and remember only the
      // permitted main section, never a document, object ID or form.
      return {actor, key, pendingCompany, page:candidate, fromLink};
    });
  }, [actor, key, pendingCompany, actorRole, companyRole]);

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
      if (!selection.fromLink && permittedPage(selection.page, actorRole, companyRole)) window.sessionStorage.setItem(key, selection.page);
      else window.sessionStorage.removeItem(key);
    } catch (_error) { /* navigation still works without browser storage */ }
  }, [key, explicit, selection, pendingCompany, actorRole, companyRole, context?.selectedCompanyId]);

  return [page, setPage];
}
