import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SupportDataAccessPanel from './SupportDataAccessPanel';

const companies = [
  {id: 1, name: 'АльянсСтрой'},
  {id: 2, name: 'Ромашка'},
];

function renderPanel(role = 'platform_support') {
  const fetchJson = jest.fn(async () => ({
    active: [{
      id: 8,
      companyId: 2,
      companyName: 'Ромашка',
      actorUserId: 15,
      actorName: 'Ирина',
      reason: 'не открывается смета',
      accessMode: 'read',
      expiresAt: '2026-12-11T18:00:00',
      status: 'active',
    }],
    history: [{
      id: 3,
      companyId: 1,
      companyName: 'АльянсСтрой',
      actorName: 'Владелец',
      reason: 'проверяли договор',
      openedAt: '2026-12-01T10:00:00',
      status: 'closed',
    }],
    actors: [{actorUserId: 15, actorName: 'Ирина'}],
    requests: [{
      id: 41,
      at: '2026-12-11T17:05:00',
      actorName: 'Ирина',
      companyId: 2,
      method: 'GET',
      path: '/projects',
      reason: 'не открывается смета',
    }],
  }));
  const sendJson = jest.fn(async () => ({ok: true, json: async () => ({ok: true, session: {id: 9}})}));
  render(
    <SupportDataAccessPanel
      C={{text: '#111', textSec: '#444', textMuted: '#777', bg: '#fff', border: '#ddd'}}
      companies={companies}
      user={{id: 15, role, name: 'Ирина'}}
      canAllowWrite={role !== 'platform_support'}
      fetchJson={fetchJson}
      sendJson={sendJson}
    />,
  );
  return {fetchJson, sendJson};
}

test('shows the support access tab content and posts a read-only session', async () => {
  const {sendJson} = renderPanel();
  expect(await screen.findByRole('region', {name: 'Доступ поддержки'})).toBeInTheDocument();
  expect(screen.getByText(/Активные сессии/)).toBeInTheDocument();
  expect(screen.getByText('Журнал запросов')).toBeInTheDocument();
  expect(screen.queryByText('Разрешить изменения данных')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Компания'), {target: {value: '1'}});
  fireEvent.change(screen.getByLabelText('Причина'), {target: {value: 'смотрим АльянсСтрой'}});
  fireEvent.click(screen.getByRole('button', {name: 'Открыть доступ'}));
  await waitFor(() => expect(sendJson).toHaveBeenCalled());
  const body = JSON.parse(sendJson.mock.calls[0][1].body);
  expect(body).toEqual(expect.objectContaining({
    companyId: 1,
    reason: 'смотрим АльянсСтрой',
    allowWrite: false,
  }));
});

test('owner can mark a separate write permission', async () => {
  renderPanel('system_owner');
  expect(await screen.findByLabelText('Разрешить изменения данных')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Разрешить изменения данных'));
  fireEvent.change(screen.getByLabelText('Компания'), {target: {value: '2'}});
  fireEvent.change(screen.getByLabelText('Причина'), {target: {value: 'нужно исправить'}});
  fireEvent.click(screen.getByRole('button', {name: 'Открыть доступ'}));
  expect(await screen.findByText(/Доступ открыт/)).toBeInTheDocument();
});

test('журнал и история показывают один момент в МСК с секундами независимо от зоны браузера', async () => {
  const fetchJson = jest.fn(async () => ({
    history: [{
      id: 1, actorName: 'Оператор', status: 'closed', reason: 'Сверка времени',
      openedAt: '2026-12-31T21:01:02Z', closedAt: '2027-01-01T02:06:07+05:00',
    }],
    requests: [
      {id: 2, at: '2026-12-31 21:01:02.123456', method: 'GET', path: '/reports'},
      {id: 3, at: 'invalid', method: 'GET', path: '/documents'},
    ],
  }));
  const sendJson = jest.fn();
  render(<SupportDataAccessPanel fetchJson={fetchJson} sendJson={sendJson} />);
  const request = await screen.findByText(/GET \/reports/);
  expect(request).toHaveTextContent('01.01.2027 00:01:02 МСК');
  const session = screen.getByText(/Сверка времени/);
  expect(session).toHaveTextContent('01.01.2027 00:01:02 МСК');
  expect(session).toHaveTextContent('01.01.2027 00:06:07 МСК');
  expect(screen.getByText(/GET \/documents/)).toHaveTextContent('нет данных');
  expect(sendJson).not.toHaveBeenCalled();
});
