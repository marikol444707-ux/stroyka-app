import { fireEvent, render, screen } from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

const colors = {
  bg: '#fff', bgWhite: '#fff', text: '#111', textSec: '#333', textMuted: '#777',
  accent: '#f60', success: '#080', successLight: '#efe', successBorder: '#080',
  warning: '#b70', warningLight: '#ffe', warningBorder: '#b70', danger: '#c00',
  dangerLight: '#fee', dangerBorder: '#c00', info: '#06c', infoLight: '#eef',
  infoBorder: '#06c', border: '#ccc',
};

test('demo tab shows the company and sample-company buttons', async () => {
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => {
      if (String(url).includes('/demo-requests')) {
        return [{ id: 5, company_name: 'ООО Заявка', contact_name: 'Анна', phone: '', email: 'a@client.example', status: 'Новая' }];
      }
      if (String(url).includes('/system/demo-company')) return { company: null, users: [] };
      if (String(url).includes('/system/dashboard')) return {};
      if (String(url).includes('/system/tariffs')) return [{ id: 'demo', trialDays: 14, name: 'Демо' }];
      return [];
    },
  }));
  render(
    <SystemOwnerCabinet
      user={{ name: 'Владелец', role: 'system_owner' }}
      setUser={jest.fn()}
      C={colors}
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
  fireEvent.click(await screen.findByRole('button', { name: /Демо-заявки/ }));
  expect(await screen.findByRole('button', { name: 'Создать компанию' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Создать/пересоздать демо-компанию' })).toBeTruthy();
});
