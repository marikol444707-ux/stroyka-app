import {act, fireEvent, render, screen} from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';

const colors = {
  bg: '#101828',
  bgWhite: '#fff',
  card: '#1d2939',
  text: '#fff',
  textSec: '#d0d5dd',
  textMuted: '#98a2b3',
  accent: '#f60',
  success: '#0a6',
  successLight: '#e8fff7',
  successBorder: '#0a6',
  warning: '#b70',
  warningLight: '#fff7e0',
  warningBorder: '#b70',
  danger: '#d22',
  dangerLight: '#fff0f0',
  dangerBorder: '#d22',
  info: '#2684ff',
  infoLight: '#eef6ff',
  infoBorder: '#2684ff',
  border: '#344054',
};

const clientUser = {
  id: 17,
  name: 'Анна Директор',
  email: 'anna@client.test',
  role: 'директор',
  roleLabel: 'Директор компании',
  active: true,
  companyId: 42,
  companyName: 'ООО Клиент',
  platformAccountName: 'Группа',
  accountLevel: false,
};

const resetLink = 'https://stroyka26.pro/?passwordReset=issued-once&email=anna%40client.test';

function renderCabinet(role = 'system_owner') {
  global.fetch = jest.fn(async (url, options = {}) => {
    const path = String(url);
    if (path.includes('/password-reset-link')) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          resetLink,
          expiresAt: '11.12.2026 10:24',
          expiresInMinutes: 30,
          emailSent: false,
          userId: 17,
          email: 'anna@client.test',
        }),
      };
    }
    if (path.includes('/system/client-users')) {
      return {ok: true, json: async () => [clientUser]};
    }
    return {ok: true, json: async () => (path.includes('/system/dashboard') ? {} : [])};
  });
  return render(
    <SystemOwnerCabinet
      user={{id: 1, name: 'Владелец', role}}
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

describe('SystemOwnerCabinet client access reset', () => {
  const originalConfirm = window.confirm;
  const originalAlert = window.alert;
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    window.confirm = jest.fn(() => true);
    window.alert = jest.fn();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {writeText: jest.fn().mockResolvedValue(undefined)},
    });
  });

  afterEach(() => {
    window.confirm = originalConfirm;
    window.alert = originalAlert;
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: originalClipboard});
  });

  async function openUsers() {
    renderCabinet();
    fireEvent.click(screen.getByRole('button', {name: /Пользователи клиентов/}));
    expect(await screen.findByText('Анна Директор')).toBeInTheDocument();
  }

  test('asks for confirmation, then shows the one-time link, its expiry and copy', async () => {
    await openUsers();
    await act(async()=>{fireEvent.click(screen.getByRole('button', {name: 'Сбросить доступ'}));});
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('anna@client.test'));
    expect(window.confirm.mock.calls[0][0]).toContain('Пароль вы не увидите');
    const post = global.fetch.mock.calls.find(([, options]) => options && options.method === 'POST' && String(options.body || '').includes('{}'));
    expect(String(post[0])).toContain('/system/client-users/17/password-reset-link');
    expect(await screen.findByText(resetLink)).toBeInTheDocument();
    expect(screen.getByText(/действует до 11\.12\.2026 10:24/)).toBeInTheDocument();
    expect(screen.getByText(/срабатывает один раз/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Скопировать'}));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(resetLink);
  });

  test('does not issue a link when confirmation is cancelled', async () => {
    window.confirm = jest.fn(() => false);
    await openUsers();
    await act(async()=>{fireEvent.click(screen.getByRole('button', {name: 'Сбросить доступ'}));});
    expect(global.fetch.mock.calls.some(([url]) => String(url).includes('/password-reset-link'))).toBe(false);
    expect(screen.queryByText(resetLink)).not.toBeInTheDocument();
  });

  test('hides the action from platform support', async () => {
    renderCabinet('platform_support');
    fireEvent.click(screen.getByRole('button', {name: /Пользователи клиентов/}));
    expect(await screen.findByText('Анна Директор')).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Сбросить доступ'})).not.toBeInTheDocument();
  });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
