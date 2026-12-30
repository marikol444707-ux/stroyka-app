import { render, screen } from '@testing-library/react';

import SupportDataAccessNotice from './SupportDataAccessNotice';
import { SUPPORT_DATA_VIEW_KEY } from './supportDataAccess';

afterEach(() => {
  sessionStorage.clear();
  global.fetch = undefined;
});

test('director sees who is viewing the company and the past visits', async () => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      active: [{id: 8, actorName: 'Ирина', expiresAt: new Date(Date.now() + 60000).toISOString(), accessMode: 'read'}],
      history: [{id: 3, actorName: 'Владелец', openedAt: '2026-12-01T10:00:00', reason: 'проверяли договор'}],
    }),
  }));
  render(
    <SupportDataAccessNotice
      user={{id: 4, role: 'директор', name: 'Директор'}}
      API=""
      companyContext={{mode: 'company', selectedCompanyId: 1}}
    />,
  );
  expect(await screen.findByText(/Поддержка · Ирина · только просмотр до/)).toBeInTheDocument();
  expect(screen.getByRole('region', {name: 'Прошлые входы поддержки'})).toBeInTheDocument();
  expect(screen.getByText(/проверяли договор/)).toHaveTextContent('01.12.2026 13:00:00 МСК');
  expect(global.fetch).toHaveBeenCalledWith(
    '/company/support-data-access',
    expect.objectContaining({
      headers: expect.objectContaining({'X-Company-Id': '1', 'X-Company-Mode': 'company'}),
    }),
  );
});

test('support employee sees the viewing bar instead of the client cabinet', () => {
  sessionStorage.setItem(SUPPORT_DATA_VIEW_KEY, JSON.stringify({
    id: 8,
    companyId: 1,
    companyName: 'АльянсСтрой',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    accessMode: 'read',
    actorUserId: 15,
    actorName: 'Ирина',
  }));
  global.fetch = jest.fn();
  render(
    <SupportDataAccessNotice
      user={{id: 15, role: 'директор', supportView: true, name: 'Ирина'}}
      API=""
    />,
  );
  expect(screen.getByText(/Вы просматриваете данные компании «АльянсСтрой»/)).toBeInTheDocument();
  expect(screen.getByRole('button', {name: 'Вернуться в кабинет'})).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});
