import { useEffect, useMemo, useState } from 'react';
import { countCrmDueToday, useCrmBusinessDay } from './crmDueToday';

export default function useCrmDueTodayCount({ API = '', enabled = false, leads, scope = '' } = {}) {
  const [summary, setSummary] = useState(null);
  const today = useCrmBusinessDay();
  // An empty queue on the CRM page is authoritative too.
  const localCount = useMemo(() => Array.isArray(leads) ? countCrmDueToday(leads, today) : null, [leads, today]);
  const needsSummary = enabled && localCount === null;

  useEffect(() => {
    setSummary(null);
    if (!needsSummary) return undefined;
    let cancelled = false;
    fetch(API + '/crm/lead-summaries')
      .then(response => (response.ok ? response.json() : []))
      .then(rows => {
        if (!cancelled) setSummary({scope, today, count:countCrmDueToday(rows, today)});
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [API, needsSummary, scope, today]);

  if (!enabled) return 0;
  return localCount ?? (summary?.scope === scope && summary.today === today ? summary.count : 0);
}
