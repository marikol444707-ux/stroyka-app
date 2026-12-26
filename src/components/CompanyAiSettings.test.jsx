import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CompanyAiSettings from './CompanyAiSettings';

const colors = { text: '#111', textSec: '#333', textMuted: '#666', danger: '#b00' };

test('a director confirms the yandex notice before switching AI on', async () => {
  const ack = 'Ознакомлен: данные передаются ООО „Яндекс.Облако“ (РФ) по поручению';
  global.fetch = jest.fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        enabled: false,
        canManage: true,
        acknowledgementText: ack,
        hint: 'Функция ИИ выключена. Включить её может только директор в разделе «Настройки».',
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ enabled: true, acknowledgementText: ack, hint: '' }),
    });

  render(
    <CompanyAiSettings
      API="/api"
      C={colors}
      btnO={{}}
      btnG={{}}
      card={{}}
      companyId={2}
      user={{ id: 5, role: 'директор' }}
    />,
  );

  expect(await screen.findByText(/разделе «Настройки»/)).toBeInTheDocument();
  const button = screen.getByRole('button', { name: 'Включить ИИ' });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: ack }));
  fireEvent.click(button);
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
  const body = JSON.parse(global.fetch.mock.calls[1][1].body);
  expect(body).toEqual({ enabled: true, acknowledged: true });
  expect(global.fetch.mock.calls[1][0]).toBe('/api/company/ai-feature');
});

test('ошибка проверки ИИ снимает вечную загрузку', async () => {
  global.fetch = jest.fn().mockRejectedValue(new Error('network'));
  render(<CompanyAiSettings API="/api" C={colors} companyId={2} user={{role:'директор'}}/>);
  expect(screen.getByText('Проверяем состояние ИИ…')).toBeInTheDocument();
  expect(await screen.findByText(/Не удалось получить состояние ИИ/)).toBeInTheDocument();
});

test('HTML вместо статуса не означает, что ИИ выключен', async () => {
  global.fetch = jest.fn().mockResolvedValue({ok:true, headers:{get:()=> 'text/html'}});
  render(<CompanyAiSettings API="/api" C={colors} companyId={2} user={{role:'директор'}}/>);
  expect(await screen.findByText(/Не удалось получить состояние ИИ/)).toBeInTheDocument();
  expect(screen.queryByText(/Функция ИИ выключена/)).toBeNull();
  expect(fetch.mock.calls[0][1].cache).toBe('no-store');
});
