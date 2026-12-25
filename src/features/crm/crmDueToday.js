export const isCrmDueToday = (lead, today = new Date().toISOString().slice(0, 10)) => {
  if (!lead || lead.stage === 'Отказ') return false;
  const contact = String(lead.nextContactAt || '').slice(0, 10);
  const task = String(lead.nextTaskDueDate || '').slice(0, 10);
  return contact === today || task === today;
};

export const countCrmDueToday = (leads = [], today) => (
  (Array.isArray(leads) ? leads : []).filter(lead => isCrmDueToday(lead, today)).length
);
