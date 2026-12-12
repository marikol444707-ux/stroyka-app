import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import CompanyExportButton from './CompanyExportButton';

test('a large platform export is polled until the archive is ready', async () => {
  const calls = [];
  global.fetch = jest.fn(async (url, options = {}) => {
    calls.push(String(url));
    if (options.method === 'POST') {
      return {ok: true, json: async () => ({id: 4, status: 'queued', downloadUrl: null})};
    }
    return {ok: true, json: async () => ({id: 4, status: 'ready', downloadUrl: '/system/companies/10/data-export/4/download'})};
  });
  render(<CompanyExportButton API="" companyId={10} companyName="Альфа" btnG={{}} />);
  fireEvent.click(screen.getByRole('button', {name: 'Выгрузить данные Альфа'}));
  expect(await screen.findByText('Готовим архив')).toBeTruthy();
  expect(await screen.findByRole('button', {name: 'Скачать архив'}, {timeout: 4000})).toBeTruthy();
  expect(calls.some(url => url === '/system/companies/10/data-export/4')).toBe(true);
});
