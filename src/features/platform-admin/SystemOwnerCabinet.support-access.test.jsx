import { fireEvent, render, screen } from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

beforeEach(() => {
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => String(url).includes('/system/dashboard')
      ? {monthRevenue: 0, yearRevenue: 0}
      : (String(url).includes('/system/support-data-access')
        ? {active: [], history: [], actors: [], requests: []}
        : []),
  }));
});

afterEach(() => {
  localStorage.clear();
});

test('cabinet has a support data access tab', async () => {
  render(
    <SystemOwnerCabinet
      user={{id: 1, name: 'Владелец', role: 'system_owner'}}
      setUser={jest.fn()}
      C={{bg: '#101828', text: '#fff', textSec: '#d0d5dd', textMuted: '#98a2b3', border: '#333', accent: '#f97316'}}
      card={{}}
      btnO={{}}
      btnG={{}}
      btnGr={{}}
      btnR={{}}
      inp={{}}
      badge={() => ({})}
      API=""
    />,
  );
  await screen.findByText('🏢 Активные компании');
  fireEvent.click(screen.getByRole('button', {name: 'Доступ поддержки'}));
  expect(await screen.findByText('Доступ поддержки к данным клиента')).toBeInTheDocument();
  expect(screen.getByLabelText('Разрешить изменения данных')).toBeInTheDocument();
});
