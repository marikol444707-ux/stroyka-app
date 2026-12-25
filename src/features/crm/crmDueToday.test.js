import { countCrmDueToday, isCrmDueToday } from './crmDueToday';

test('counts only inquiries waiting for a contact today', () => {
  const today = '2026-12-25';
  expect(isCrmDueToday({ nextContactAt: today, stage: 'Новый' }, today)).toBe(true);
  expect(isCrmDueToday({ nextTaskDueDate: today, stage: 'Договор' }, today)).toBe(true);
  expect(isCrmDueToday({ nextContactAt: today, stage: 'Отказ' }, today)).toBe(false);
  expect(countCrmDueToday([
    { nextContactAt: today, stage: 'Новый' },
    { nextContactAt: '2026-12-26', stage: 'Новый' },
  ], today)).toBe(1);
});
