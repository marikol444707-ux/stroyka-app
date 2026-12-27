import { useEffect, useMemo, useState } from 'react';
import { countCrmDueToday } from './crmDueToday';

export default function useCrmDueTodayCount({ API = '', enabled = false, leads, scope = '' } = {}) {
  const [summary, setSummary] = useState(null);
  // An empty queue on the CRM page is authoritative too.
  const localCount = useMemo(() => Array.isArray(leads) ? countCrmDueToday(leads) : null, [leads]);
  const needsSummary = enabled && localCount === null;

  useEffect(() => {
    setSummary(null);
    if (!needsSummary) return undefined;
    let cancelled = false;
    fetch(API + '/crm/lead-summaries')
      .then(response => (response.ok ? response.json() : []))
      .then(rows => {
        if (!cancelled) setSummary({scope, count:countCrmDueToday(rows)});
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [API, needsSummary, scope]);

  if (!enabled) return 0;
  return localCount ?? (summary?.scope === scope ? summary.count : 0);
}
