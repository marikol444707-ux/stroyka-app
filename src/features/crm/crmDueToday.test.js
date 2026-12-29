import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { CompanyTimeZone } from '../../utils/moscowTime';
import { countCrmDueToday, isCrmDueToday, isCrmPastDue, useCrmBusinessDay } from './crmDueToday';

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

function Queue({zone}) {
  return <CompanyTimeZone.Provider value={zone}><QueueContents/></CompanyTimeZone.Provider>;
}

function QueueContents() {
  const today = useCrmBusinessDay();
  const lead = {nextContactAt:'2026-12-30', stage:'Новый'};
  return <div>{today}: {isCrmDueToday(lead, today) ? 'На сегодня' :
    isCrmPastDue(lead.nextContactAt, today) ? 'Просрочено' : 'Впереди'}</div>;
}

test('updates the visible queue after midnight in the selected company timezone', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-29T20:59:50Z'));
  const {rerender, unmount} = render(<Queue zone="Europe/Moscow"/>);
  try {
    expect(screen.getByText('2026-12-29: Впереди')).toBeTruthy();
    act(() => jest.advanceTimersByTime(30000));
    expect(screen.getByText('2026-12-30: На сегодня')).toBeTruthy();
    // Same instant, another company's calendar. The stored date is unchanged.
    rerender(<Queue zone="Europe/Kaliningrad"/>);
    expect(screen.getByText('2026-12-29: Впереди')).toBeTruthy();
    rerender(<Queue zone="Europe/Moscow"/>);
    jest.setSystemTime(new Date('2026-12-30T21:00:20Z'));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(screen.getByText('2026-12-31: Просрочено')).toBeTruthy();
  } finally {
    unmount();
    jest.useRealTimers();
  }
});

test('default queue date uses Moscow midnight, not UTC midnight', () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date('2026-12-29T21:01:00Z'));
    expect(isCrmDueToday({nextTaskDueDate:'2026-12-30'})).toBe(true);
    expect(isCrmDueToday({nextTaskDueDate:'2026-12-29'})).toBe(false);
    expect(isCrmPastDue('2026-12-29','2026-12-30')).toBe(true);
    expect(isCrmPastDue('2026-12-30','2026-12-30')).toBe(false);
    expect(isCrmPastDue('', '2026-12-30')).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});
