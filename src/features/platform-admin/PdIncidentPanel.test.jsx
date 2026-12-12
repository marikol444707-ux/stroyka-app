import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import PdIncidentPanel from './PdIncidentPanel';

const companies = [{id: 10, name: 'Альфа'}, {id: 20, name: 'Бета'}];
const recorded = {
  id: 3,
  detectedAt: '2026-12-12 08:00:00Z',
  companyIds: [10],
  categories: ['Сведения о сотрудниках'],
  description: 'Пропали контакты',
  status: 'recorded',
  timers: [
    {hours: 12, label: '12 часов с момента обнаружения', remainingSeconds: -3600, overdue: true},
    {hours: 24, label: '24 часа с момента обнаружения', remainingSeconds: 39600, overdue: false},
    {hours: 72, label: '72 часа с момента обнаружения', remainingSeconds: 212400, overdue: false},
  ],
  notices: [],
};

function renderPanel() {
  const sendJson = jest.fn(async (path) => ({
    ok: true,
    json: async () => path.endsWith('/notify') ? {...recorded, status: 'notified'} : recorded,
  }));
  const fetchJson = jest.fn(async () => ({items: []}));
  render(
    <PdIncidentPanel
      API=""
      C={{text:'#111', textSec:'#666', danger:'#a00'}}
      card={{}}
      inp={{}}
      btnO={{}}
      btnG={{}}
      btnR={{}}
      companies={companies}
      sendJson={sendJson}
      fetchJson={fetchJson}
    />,
  );
  return sendJson;
}

test('recording an incident does not send mail', async () => {
  const sendJson = renderPanel();
  fireEvent.click(screen.getByLabelText('Альфа'));
  fireEvent.click(screen.getByLabelText('Сведения о сотрудниках'));
  fireEvent.change(screen.getByLabelText('Описание инцидента'), {target: {value: 'Пропали контакты'}});
  fireEvent.click(screen.getByRole('button', {name: 'Записать инцидент'}));
  await screen.findByText('Инцидент №3');
  expect(sendJson).toHaveBeenCalledTimes(1);
  expect(sendJson.mock.calls[0][0]).toBe('/system/pd-incidents');
  expect(sendJson.mock.calls[0][0]).not.toContain('notify');
  const body = JSON.parse(sendJson.mock.calls[0][1].body);
  expect(body.confirmSend).toBeUndefined();
  expect(body.companyIds).toEqual([10]);
});

test('mail is sent only after the second confirmation', async () => {
  const sendJson = renderPanel();
  fireEvent.click(screen.getByLabelText('Альфа'));
  fireEvent.click(screen.getByLabelText('Сведения о сотрудниках'));
  fireEvent.change(screen.getByLabelText('Описание инцидента'), {target: {value: 'Пропали контакты'}});
  fireEvent.click(screen.getByRole('button', {name: 'Записать инцидент'}));
  const sendButton = await screen.findByRole('button', {name: 'Отправить письма директорам'});
  expect(sendButton).toBeDisabled();
  fireEvent.click(sendButton);
  expect(sendJson).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('Подтверждаю отправку писем директорам выбранных компаний'));
  fireEvent.click(sendButton);
  await waitFor(() => expect(sendJson).toHaveBeenCalledTimes(2));
  expect(sendJson.mock.calls[1][0]).toBe('/system/pd-incidents/3/notify');
  expect(JSON.parse(sendJson.mock.calls[1][1].body)).toEqual({confirmSend: true});
  expect(screen.getByText('12 часов с момента обнаружения: срок прошёл')).toBeTruthy();
  expect(screen.getByText('24 часа с момента обнаружения: осталось 11 ч 0 мин')).toBeTruthy();
});
