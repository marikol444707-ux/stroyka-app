import { fireEvent, render, screen } from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

function renderCabinet(role) {
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => String(url).includes('/system/dashboard')
      ? {monthRevenue: 0, yearRevenue: 0}
      : [],
  }));
  return render(
    <SystemOwnerCabinet
      user={{name: 'Владелец', role}}
      setUser={jest.fn()}
      C={{bg:'#fff', text:'#111', textSec:'#666', border:'#ddd', accent:'#f60'}}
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
}

afterEach(() => {
  global.fetch = undefined;
});

test('only the platform owner sees the personal-data incident tab', async () => {
  const owner = renderCabinet('system_owner');
  expect(await screen.findByRole('button', {name: 'Инцидент ПДн'})).toBeTruthy();
  owner.unmount();
  renderCabinet('platform_admin');
  expect(screen.queryByRole('button', {name: 'Инцидент ПДн'})).toBeNull();
});

test('the incident tab opens the record form without sending mail', async () => {
  renderCabinet('system_owner');
  fireEvent.click(await screen.findByRole('button', {name: 'Инцидент ПДн'}));
  expect(await screen.findByRole('button', {name: 'Записать инцидент'})).toBeTruthy();
  expect(screen.getByText(/Текст письма — черновик/)).toBeTruthy();
  const calls = global.fetch.mock.calls.map(call => String(call[0]));
  expect(calls.some(url => url.includes('/notify'))).toBe(false);
});
