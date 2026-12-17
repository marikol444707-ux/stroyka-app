import {useEffect, useState} from 'react';

// Keep the bell independent of the full CRM cards, which load on the CRM page.
export function useLeadAlerts(API, user, context, open) {
  const companyId = context?.mode === 'company' && Number(context.selectedCompanyId);
  const role = context?.selectedCompany?.role || user?.role;
  const allowed = ['директор', 'зам_директора', 'менеджер_crm'].includes(role);
  const scope = companyId > 0 && user?.id && allowed && !context.loading && !user.supportDataSession
    ? [user.id, companyId, role].join('/') : '';
  const [feed, setFeed] = useState(null);

  useEffect(() => {
    if (!scope) {
      setFeed(null);
      return undefined;
    }
    const controller = new AbortController();
    const {signal} = controller;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch(API + '/crm/lead-summaries?notifications_only=true', {
          signal, cache: 'no-store', credentials: 'include',
          headers: {'X-Company-Mode': 'company', 'X-Company-Id': String(companyId)},
        });
        const rows = response.ok ? await response.json() : [];
        if (!signal.aborted) setFeed({scope, rows: Array.isArray(rows)
          ? rows.filter(row => Number(row?.companyId) === companyId) : []});
      } catch {
        if (!signal.aborted) setFeed(null);
      } finally {
        pending = false;
      }
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [API, companyId, scope, open]);
  return scope && feed?.scope === scope ? feed.rows : [];
}
