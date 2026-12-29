import { useEffect, useState } from 'react';
import { businessDate, useCompanyZone } from '../../utils/moscowTime';

// Deadline inputs are calendar dates. Do not shift the stored day when the
// viewer or the server is in a different timezone.
const crmDueDate = value => String(value || '').slice(0, 10);

export function useCrmBusinessDay() {
  const zone = useCompanyZone();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return businessDate(new Date(now), zone);
}

export const isCrmPastDue = (value, today) => {
  const day = crmDueDate(value);
  return Boolean(day && day < today);
};

export const isCrmDueToday = (lead, today = businessDate()) => {
  if (!lead || lead.stage === 'Отказ') return false;
  const contact = crmDueDate(lead.nextContactAt);
  const task = crmDueDate(lead.nextTaskDueDate);
  return contact === today || task === today;
};

export const countCrmDueToday = (leads = [], today) => (
  (Array.isArray(leads) ? leads : []).filter(lead => isCrmDueToday(lead, today)).length
);
