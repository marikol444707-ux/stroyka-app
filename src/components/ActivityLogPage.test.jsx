import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import ActivityLogPage from './ActivityLogPage';

const theme = {
  text: '#111',
  textMuted: '#666',
  textSec: '#333',
  border: '#ddd',
  bgWhite: '#fff',
  accent: '#f97316',
};

const foreignBrowserRow = {
  id: 'local-1',
  user: 'Директор QA-02',
  role: 'директор',
  action: 'Создал проект QA-02',
  time: '01.01.2020, 10:00:00',
};

test('journal shows the company audit log and ignores the shared browser feed', async () => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => [{
      id: 15,
      userName: 'Инженер QA-01',
      userRole: 'главный_инженер',
      action: 'Открыл объект',
      description: 'QA · Штукатурка',
      createdAt: '2026-12-11T09:00:00',
    }],
  }));
  render(
    <ActivityLogPage
      C={theme}
      activityLog={[foreignBrowserRow]}
      auditLog={[{
        id: 9,
        userName: 'Инженер QA-01',
        userRole: 'главный_инженер',
        action: 'Локальная копия не нужна',
        createdAt: '2026-12-11T08:00:00',
      }]}
      roleLabels={{ главный_инженер: 'Гл. инженер' }}
      companyKey="company:2"
    />,
  );
  expect(screen.queryByText(/Директор QA-02/)).toBeNull();
  expect(screen.queryByText(/QA-02/)).toBeNull();
  await waitFor(() => expect(screen.getByText(/Открыл объект/)).toBeTruthy());
  expect(screen.queryByText(/Директор QA-02/)).toBeNull();
  expect(screen.getByRole('option', { name: 'Инженер QA-01' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'Директор QA-02' })).toBeNull();
});
