import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SystemOwnerCabinet from './SystemOwnerCabinet';
import { confirmationMatches, DELETE_CONFIRM_WORD } from './clientUserAccess';

const colors = {
  bg: '#fff', bgWhite: '#fff', text: '#111', textSec: '#444', textMuted: '#777', border: '#ddd',
  accent: '#f97316', danger: '#b91c1c', dangerLight: '#fff0f0', dangerBorder: '#b91c1c',
  success: '#047857', successLight: '#ecfdf5', successBorder: '#047857',
  warning: '#b45309', warningLight: '#fffbeb', warningBorder: '#b45309',
  info: '#0369a1', infoLight: '#e0f2fe', infoBorder: '#0369a1',
};

const ivan = {
  id: 8,
  name: 'Иван Мастер',
  email: 'ivan@client.test',
  role: 'мастер',
  roleLabel: 'Мастер',
  active: true,
  companyId: 2,
  companyName: 'Тихая',
  createdAt: '2026-01-02 10:00:00',
  lastLoginAt: '2026-10-01 09:00:00',
  actions30d: 1,
};

const petr = {
  id: 9,
  name: 'Пётр Кладовщик',
  email: 'petr@client.test',
  role: 'кладовщик',
  roleLabel: 'Кладовщик',
  active: true,
  companyId: 2,
  companyName: 'Тихая',
  createdAt: '2026-02-02 10:00:00',
  lastLoginAt: null,
  actions30d: 0,
};

function mockFetch(people = [ivan]) {
  const calls = [];
  global.fetch = jest.fn(async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const path = String(url);
    if (path.includes('/system/client-users/delete')) {
      const body = JSON.parse(options.body || '{}');
      return {
        ok: true,
        json: async () => ({
          ok: true,
          results: (body.userIds || []).map((id) => ({ ok: true, userId: id, mode: 'hard', name: 'Иван' })),
        }),
      };
    }
    if (path.includes('/system/usage/')) {
      return { ok: true, json: async () => ({ id: 2, name: 'Тихая', activityByDay: [] }) };
    }
    if (path.includes('/system/usage')) {
      return { ok: true, json: async () => [{
        id: 2, name: 'Тихая', plan: 'pro', usersTotal: people.length, usersActive: people.length,
        lastLoginAt: '2026-10-01 09:00:00', actions30d: 1, staleLogin: false, planEndingSoon: false, planEnded: false,
        paymentAccess: { status: 'active', label: 'Оплачено' },
      }] };
    }
    if (path.includes('/system/client-users')) return { ok: true, json: async () => people };
    if (path.includes('/system/companies')) {
      return { ok: true, json: async () => [{ id: 2, name: 'Тихая', active: true, platform_account_id: 4 }] };
    }
    if (path.includes('/system/dashboard')) return { ok: true, json: async () => ({}) };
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

describe('client user deletion', () => {
  let alertSpy;

  beforeEach(() => {
    alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => {});
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    jest.spyOn(window, 'prompt').mockReturnValue('причина');
  });

  afterEach(() => {
    alertSpy.mockRestore();
    window.confirm.mockRestore();
    window.prompt.mockRestore();
    global.fetch = undefined;
  });

  test('confirmation accepts the email or the delete word', () => {
    expect(confirmationMatches('ivan@client.test', [ivan])).toBe(true);
    expect(confirmationMatches('  IVAN@client.test ', [ivan])).toBe(true);
    expect(confirmationMatches(DELETE_CONFIRM_WORD, [ivan, petr])).toBe(true);
    expect(confirmationMatches('ivan@client.test', [ivan, petr])).toBe(false);
    expect(confirmationMatches('не то', [ivan])).toBe(false);
  });

  test('owner confirms with the email before a user is deleted', async () => {
    const calls = mockFetch();
    renderCabinet();
    fireEvent.click(screen.getByRole('button', { name: /Пользователи клиентов/ }));
    expect(await screen.findByText('Иван Мастер')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(calls.some((call) => call.url.includes('/delete'))).toBe(false);
    const submit = screen.getByRole('button', { name: 'Удалить пользователя' });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Почему удаляем'), { target: { value: 'тестовый аккаунт' } });
    fireEvent.change(screen.getByLabelText(/Для подтверждения/), { target: { value: 'не то' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Для подтверждения/), { target: { value: 'ivan@client.test' } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => {
      const posted = calls.find((call) => call.url.includes('/system/client-users/delete'));
      expect(posted).toBeTruthy();
      expect(JSON.parse(posted.options.body)).toEqual({
        userIds: [8],
        reason: 'тестовый аккаунт',
        confirm: 'ivan@client.test',
        companyId: 2,
      });
    });
    expect(alertSpy).toHaveBeenCalled();
    expect(String(alertSpy.mock.calls[0][0])).toContain('Иван Мастер');
  });

  test('platform admin cannot delete a client user', async () => {
    mockFetch();
    renderCabinet('platform_admin');
    fireEvent.click(screen.getByRole('button', { name: /Пользователи клиентов/ }));
    expect(await screen.findByText('Иван Мастер')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Удалить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Удалить выбранных' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Заблокировать' })).toBeTruthy();
  });

  test('owner deletes several people of one company from the company card', async () => {
    const calls = mockFetch([ivan, petr]);
    renderCabinet();
    fireEvent.click(screen.getByRole('button', { name: '📈 Использование' }));
    fireEvent.click(await screen.findByRole('button', { name: '2 / 2' }));
    expect(await screen.findByText('Иван Мастер')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Выбрать Иван Мастер' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Выбрать Пётр Кладовщик' }));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить выбранных' }));
    fireEvent.change(screen.getByLabelText('Почему удаляем'), { target: { value: 'чистка тестовых' } });
    fireEvent.change(screen.getByLabelText(/Для подтверждения/), { target: { value: 'УДАЛИТЬ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Удалить пользователя' }));
    await waitFor(() => {
      const posted = calls.find((call) => call.url.includes('/system/client-users/delete'));
      expect(JSON.parse(posted.options.body)).toEqual({
        userIds: [8, 9],
        reason: 'чистка тестовых',
        confirm: 'УДАЛИТЬ',
        companyId: 2,
      });
    });
  });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
