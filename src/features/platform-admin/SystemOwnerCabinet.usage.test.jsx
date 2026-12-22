import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

const colors = {
  bg: '#fff', bgWhite: '#fff', text: '#111', textSec: '#444', textMuted: '#777', border: '#ddd',
  accent: '#f97316', danger: '#b91c1c', dangerLight: '#fff0f0', dangerBorder: '#b91c1c',
  success: '#047857', successLight: '#ecfdf5', successBorder: '#047857',
  warning: '#b45309', warningLight: '#fffbeb', warningBorder: '#b45309',
  info: '#0369a1', infoLight: '#e0f2fe', infoBorder: '#0369a1',
};

const usage = [
  {
    id: 2,
    name: 'Тихая',
    plan: 'pro',
    planEndsAt: '2026-12-20',
    paymentAccess: { status: 'read_only', label: 'Только просмотр' },
    usersTotal: 1,
    usersActive: 1,
    activeUsers7d: 0,
    activeUsers30d: 0,
    lastLoginAt: '2026-10-01 09:00:00',
    actions7d: 0,
    actions30d: 0,
    projectsCount: 1,
    estimatesCount: 0,
    requestsCount: 0,
    staleLogin: true,
    planEndingSoon: true,
    planEnded: false,
    estimateTitle: 'Секретная смета на кровлю',
  },
  {
    id: 4,
    name: 'Активная',
    plan: 'starter',
    planEndsAt: '2027-06-01',
    paymentAccess: { status: 'active', label: 'Оплачено' },
    usersTotal: 4,
    usersActive: 3,
    activeUsers7d: 2,
    activeUsers30d: 3,
    lastLoginAt: '2026-12-11 08:00:00',
    actions7d: 5,
    actions30d: 20,
    projectsCount: 2,
    estimatesCount: 3,
    requestsCount: 4,
    staleLogin: false,
    planEndingSoon: false,
    planEnded: false,
  },
];

const people = [
  {
    id: 8,
    name: 'Иван Мастер',
    email: 'ivan@client.test',
    role: 'мастер',
    roleLabel: 'Мастер',
    active: true,
    companyId: 2,
    createdAt: '2026-01-02 10:00:00',
    lastLoginAt: '2026-10-01 09:00:00',
    actions30d: 4,
    password: 'pbkdf2_secret_should_not_show',
    notes: 'Секретная смета на кровлю',
  },
  {
    id: 1,
    name: 'Я сам',
    email: 'me@platform.test',
    role: 'мастер',
    roleLabel: 'Мастер',
    active: true,
    companyId: 2,
    createdAt: '2026-01-01',
    lastLoginAt: null,
    actions30d: 0,
  },
  {
    id: 3,
    name: 'Системный',
    email: 'root@platform.test',
    role: 'мастер',
    roleLabel: 'Мастер',
    active: true,
    companyId: 1,
    createdAt: '2026-01-01',
    lastLoginAt: '2026-12-01',
    actions30d: 1,
  },
];

function mockFetch() {
  const calls = [];
  global.fetch = jest.fn(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const path = String(url);
    if (path.includes('/system/client-users/') && path.includes('/access')) {
      return { ok: true, json: async () => ({ ok: true, user: { id: 8, active: false } }) };
    }
    if (path.includes('/system/usage/')) {
      return { ok: true, json: async () => ({ ...usage[0], activityByDay: [
        { date: '2026-12-10', actions: 0 },
        { date: '2026-12-11', actions: 2 },
      ] }) };
    }
    if (path.includes('/system/usage')) return { ok: true, json: async () => usage };
    if (path.includes('/system/client-users')) return { ok: true, json: async () => people };
    if (path.includes('/system/dashboard')) {
      return { ok: true, json: async () => ({ monthRevenue: 0, yearRevenue: 0, activeCompanies: 1, inDemo: 0, suspended: 0, overdue: 0, newDemoRequests: 0 }) };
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
}

describe('platform usage and client user blocking', () => {
  let confirmSpy;
  let promptSpy;

  beforeEach(() => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    promptSpy = jest.spyOn(window, 'prompt').mockReturnValue('клиент просит');
  });

  afterEach(() => {
    confirmSpy.mockRestore();
    promptSpy.mockRestore();
    global.fetch = undefined;
  });

  test('shows companies, stale and renewal marks, and sorts the table', async () => {
    mockFetch();
    renderCabinet();
    fireEvent.click(screen.getByRole('button', { name: '📈 Использование' }));
    expect(await screen.findByText('Тихая')).toBeTruthy();
    expect(screen.getByText('Активная')).toBeTruthy();
    expect(screen.getByText('Давно не заходили')).toBeTruthy();
    expect(screen.getByText('Скоро кончается тариф')).toBeTruthy();
    expect(screen.getByRole('cell', { name: /Только просмотр/ })).toBeTruthy();
    expect(screen.queryByText('Секретная смета на кровлю')).toBeNull();

    const before = screen.getAllByRole('row').map((row) => row.textContent);
    expect(before[1]).toContain('Тихая');
    fireEvent.click(screen.getByRole('button', { name: /Компания/ }));
    const after = screen.getAllByRole('row').map((row) => row.textContent);
    expect(after[1]).toContain('Активная');
    expect(after[2]).toContain('Тихая');
  });

  test('marks a sample company as demo and does not call it neglected', async () => {
    global.fetch = jest.fn(async (url) => {
      const path = String(url);
      if (path.includes('/system/usage')) {
        return { ok: true, json: async () => [{
          id: 9,
          name: 'ООО «Учебный Образец»',
          plan: 'demo',
          isDemo: true,
          planEndsAt: null,
          paymentAccess: { status: 'active', label: 'Оплачено' },
          usersTotal: 6,
          usersActive: 6,
          lastLoginAt: null,
          actions30d: 0,
          staleLogin: false,
          planEndingSoon: false,
          planEnded: false,
        }] };
      }
      if (path.includes('/system/dashboard')) return { ok: true, json: async () => ({}) };
      return { ok: true, json: async () => [] };
    });
    renderCabinet();
    fireEvent.click(screen.getByRole('button', { name: '📈 Использование' }));
    expect(await screen.findByText('демо')).toBeTruthy();
    expect(screen.getByText('ООО «Учебный Образец»')).toBeTruthy();
    expect(screen.queryByText('Давно не заходили')).toBeNull();
    expect(screen.queryByText('Тариф закончился')).toBeNull();
  });

  test('opens the full user list and blocks only after confirmation', async () => {
    const calls = mockFetch();
    renderCabinet();
    fireEvent.click(screen.getByRole('button', { name: '📈 Использование' }));
    fireEvent.click(await screen.findByRole('button', { name: '1 / 1' }));
    expect(await screen.findByText('Иван Мастер')).toBeTruthy();
    expect(screen.getByText(/ivan@client.test/)).toBeTruthy();
    expect(screen.getAllByText(/Мастер/).length).toBeGreaterThan(0);
    expect(screen.getByText(/действий за 30 дней: 4/)).toBeTruthy();
    expect(screen.getAllByText(/последний вход/).length).toBeGreaterThan(0);
    expect(screen.queryByText('pbkdf2_secret_should_not_show')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Заблокировать' })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Заблокировать' })).toHaveLength(1);

    confirmSpy.mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Заблокировать' }));
    expect(calls.some((call) => call.url.includes('/access'))).toBe(false);

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Заблокировать' }));
    await waitFor(() => {
      const posted = calls.find((call) => call.url.includes('/access'));
      expect(posted).toBeTruthy();
      expect(JSON.parse(posted.options.body)).toEqual({ action: 'block', reason: 'клиент просит' });
    });
  });

  test('support can see usage but cannot block a person', async () => {
    mockFetch();
    renderCabinet('platform_support');
    fireEvent.click(screen.getByRole('button', { name: '📈 Использование' }));
    fireEvent.click(await screen.findByRole('button', { name: '1 / 1' }));
    expect(await screen.findByText('Иван Мастер')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Заблокировать' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Пользователи клиентов/ }));
    expect(await screen.findByText('Иван Мастер')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Заблокировать' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сбросить доступ' })).toBeNull();
  });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
