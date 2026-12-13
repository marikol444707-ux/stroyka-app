import React from 'react';
import { render, screen } from '@testing-library/react';
import DashboardActivityPanel, { activityFeedItems } from './DashboardActivityPanel';

test('home activity uses the company audit row and not the shared browser fields', () => {
  const leakedShape = {
    action: 'Создал проект: QA-02 · Объект склада',
    user: 'Директор QA-02',
    time: 'вчера',
    userName: 'Инженер QA-01',
    createdAt: '2026-12-11T10:15:00',
    description: 'Своя компания',
  };
  expect(activityFeedItems([leakedShape])[0]).toEqual(expect.objectContaining({
    action: 'Создал проект: QA-02 · Объект склада — Своя компания',
    user: 'Инженер QA-01',
  }));
  expect(activityFeedItems([leakedShape])[0].time).not.toBe('вчера');
  expect(activityFeedItems([{ action: 'Чужое', user: 'Директор QA-06', time: 'сегодня' }])[0].user).toBe('');

  render(<DashboardActivityPanel auditLog={[{
    id: 3,
    action: 'Проверил журнал',
    userName: 'Инженер QA-01',
    createdAt: '2026-12-11T10:15:00',
  }]} activityLog={[{ action: 'Чужая лента', user: 'Директор QA-02', time: 'вчера' }]} />);
  expect(screen.getByText('Проверил журнал')).toBeTruthy();
  expect(screen.getByText(/Инженер QA-01/)).toBeTruthy();
  expect(screen.queryByText(/Директор QA-02/)).toBeNull();
  expect(screen.queryByText(/Чужая лента/)).toBeNull();
});

test('dashboard uses the journal clock and Russian action labels', () => {
  expect(activityFeedItems([{action:'customer_offer',createdAt:'2026-12-01T00:26:00Z'}])[0])
    .toMatchObject({time:'01.12.2026 03:26',action:'Передача допработы заказчику'});
});
