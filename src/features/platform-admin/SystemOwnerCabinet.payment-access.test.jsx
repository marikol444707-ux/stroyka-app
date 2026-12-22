import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

const companies = [
  { id: 1, name: 'СтройКа', plan: 'pro', payment_access: { status: 'active', label: 'Оплачено', graceDays: 14 } },
  {
    id: 2,
    name: 'Клиент',
    plan: 'pro',
    platform_account_id: 4,
    platform_account_name: 'Группа',
    payment_access: {
      status: 'read_only',
      label: 'Только просмотр',
      graceDays: 14,
      suspendOn: '2026-12-25',
      readOnlySince: '2026-12-11',
    },
  },
];

function mockFetch() {
  const calls = [];
  global.fetch = jest.fn(async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/system/companies') && !options?.body) {
      return { ok: true, json: async () => companies };
    }
    if (String(url).includes('/system/dashboard')) {
      return {
        ok: true,
        json: async () => ({
          monthRevenue: 0,
          yearRevenue: 0,
          activeCompanies: 1,
          inDemo: 0,
          suspended: 0,
          overdue: 0,
          newDemoRequests: 0,
        }),
      };
    }
    return { ok: true, json: async () => [] };
  });
  return calls;
}

function renderCabinet(role = 'system_owner') {
  return render(
    <SystemOwnerCabinet
      user={{ id: 1, name: 'Владелец', role }}
      setUser={jest.fn()}
      C={{ bg: '#fff', text: '#111', textSec: '#444', textMuted: '#777', border: '#ddd', accent: '#f97316', danger: '#b91c1c', success: '#047857', warning: '#b45309', info: '#0369a1' }}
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

describe('payment lock controls on the company card', () => {
  let confirmSpy;

  beforeEach(() => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    confirmSpy.mockRestore();
    global.fetch = undefined;
  });

  test('shows status, deadline and confirmed actions, and protects company 1', async () => {
    const calls = mockFetch();
    renderCabinet('billing_admin');
    fireEvent.click(screen.getByRole('button', { name: '🏢 Аккаунты/компании' }));
    expect(await screen.findByText('Плановая блокировка 25.12.2026')).toBeTruthy();
    expect(screen.getByText('Оплата: Только просмотр')).toBeTruthy();
    expect(screen.getByLabelText('Дней до отключения Клиент')).toHaveValue(14);
    expect(screen.queryByLabelText('Дней до отключения СтройКа')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Отключить сейчас' }));
    expect(confirmSpy).toHaveBeenCalled();
    await waitFor(() => {
      const posted = calls.find((call) => String(call.url).includes('/payment-access') && call.options);
      expect(posted).toBeTruthy();
      expect(JSON.parse(posted.options.body)).toEqual({ action: 'suspend' });
    });
  });

  test('does not call the server when confirmation is declined', async () => {
    confirmSpy.mockReturnValue(false);
    const calls = mockFetch();
    renderCabinet();
    fireEvent.click(screen.getByRole('button', { name: '🏢 Аккаунты/компании' }));
    await screen.findByRole('button', { name: 'Вернуть доступ' });
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть доступ' }));
    expect(calls.some((call) => String(call.url).includes('/payment-access'))).toBe(false);
  });

  test('platform support does not see the lock buttons', async () => {
    mockFetch();
    renderCabinet('platform_support');
    fireEvent.click(screen.getByRole('button', { name: '🏢 Аккаунты/компании' }));
    expect(await screen.findByText('Клиент')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Отключить сейчас' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Перевести в просмотр' })).toBeNull();
  });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
