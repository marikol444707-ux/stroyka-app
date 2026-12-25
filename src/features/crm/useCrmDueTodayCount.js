import { useEffect, useState } from 'react';
import { countCrmDueToday } from './crmDueToday';

export default function useCrmDueTodayCount({ API = '', enabled = false, leads = [] } = {}) {
  const [count, setCount] = useState(() => countCrmDueToday(leads));

  useEffect(() => {
    if (Array.isArray(leads) && leads.length) {
      setCount(countCrmDueToday(leads));
    }
  }, [leads]);

  useEffect(() => {
    if (!enabled || !API) return undefined;
    let cancelled = false;
    fetch(API + '/crm/lead-summaries')
      .then(response => (response.ok ? response.json() : []))
      .then(rows => {
        if (!cancelled) setCount(countCrmDueToday(rows));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [API, enabled]);

  return count;
}
