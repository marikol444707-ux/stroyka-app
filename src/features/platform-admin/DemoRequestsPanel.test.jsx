import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import DemoRequestsPanel from './DemoRequestsPanel';

const request = {
  id: 5,
  company_name: 'ООО Заявка',
  contact_name: 'Анна Пример',
  phone: '+70000000001',
  email: 'anna@client.example',
  status: 'Новая',
  comment: 'Хотим посмотреть',
};

function renderPanel(extra = {}) {
  const sendJson = jest.fn(async (path) => {
    if (String(path).includes('/create-company')) {
      return {
        ok: true,
        json: async () => ({
          id: 42,
          alreadyCreated: false,
          inviteCode: 'DIRECT01',
          onboarding: { companyName: 'ООО Заявка', roleLabel: 'Директор компании', expiresAt: '2026-12-30 10:00:00' },
        }),
      };
    }
    if (String(path).endsWith('/system/demo-company')) {
      return { ok: true, json: async () => ({ company: { id: 9, name: 'ООО «Учебный Образец»', isDemo: true }, users: [] }) };
    }
    return { ok: true, json: async () => ({}) };
  });
  render(
    <DemoRequestsPanel
      requests={[request]}
      demoCompany={{ company: null, users: [] }}
      tariffs={[{ id: 'demo', trialDays: 14 }]}
      sendJson={sendJson}
      onReload={jest.fn()}
      C={{ text: '#111', textSec: '#333', textMuted: '#777', info: '#06c', infoLight: '#eef', infoBorder: '#06c', warning: '#b70', success: '#080', bgWhite: '#fff', border: '#ccc' }}
      badge={() => ({})}
      {...extra}
    />,
  );
  return sendJson;
}

test('review form creates a company and offers the invite link', async () => {
  const writeText = jest.fn(async () => {});
  Object.assign(navigator, { clipboard: { writeText } });
  window.alert = jest.fn();
  const sendJson = renderPanel();
  fireEvent.click(screen.getByRole('button', { name: 'Создать компанию' }));
  expect(screen.getByLabelText('Название компании')).toHaveValue('ООО Заявка');
  expect(screen.getByLabelText('Дней пробного тарифа')).toHaveValue(14);
  fireEvent.change(screen.getByLabelText('ИНН'), { target: { value: '9900000010' } });
  fireEvent.click(screen.getByRole('button', { name: 'Создать и выдать приглашение' }));
  await waitFor(() => expect(screen.getByText(/invite=DIRECT01/)).toBeTruthy());
  const body = JSON.parse(sendJson.mock.calls.find((call) => String(call[0]).includes('create-company'))[1].body);
  expect(body.inn).toBe('9900000010');
  expect(body.trialDays).toBe(14);
  fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('invite=DIRECT01')));
});

test('recreate asks for confirmation and does not call the server when cancelled', async () => {
  window.confirm = jest.fn(() => false);
  const sendJson = jest.fn();
  render(
    <DemoRequestsPanel
      requests={[]}
      demoCompany={{ company: { id: 9, name: 'ООО «Учебный Образец»' }, users: [{ id: 3, role: 'прораб', roleLabel: 'Прораб', email: 'prorab@demo.invalid' }] }}
      sendJson={sendJson}
      C={{}}
      badge={() => ({})}
    />,
  );
  expect(screen.getByText(/prorab@demo.invalid/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Создать/пересоздать демо-компанию' }));
  expect(window.confirm).toHaveBeenCalled();
  expect(sendJson).not.toHaveBeenCalled();
});

test('access link is shown for a demo user and is not a password', async () => {
  const sendJson = jest.fn(async () => ({
    ok: true,
    json: async () => ({ resetLink: 'https://stroyka.example/reset?token=once', expiresAt: '11.12.2026 15:00', email: 'prorab@demo.invalid' }),
  }));
  render(
    <DemoRequestsPanel
      requests={[]}
      demoCompany={{ company: { id: 9, name: 'ООО «Учебный Образец»' }, users: [{ id: 3, role: 'прораб', roleLabel: 'Прораб', email: 'prorab@demo.invalid' }] }}
      sendJson={sendJson}
      C={{ text: '#111', textMuted: '#777', bgWhite: '#fff', border: '#ccc' }}
      badge={() => ({})}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Выдать ссылку входа' }));
  await waitFor(() => expect(screen.getByText('https://stroyka.example/reset?token=once')).toBeTruthy());
  expect(sendJson).toHaveBeenCalledWith('/system/demo-company/users/3/access-link', { method: 'POST' });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
