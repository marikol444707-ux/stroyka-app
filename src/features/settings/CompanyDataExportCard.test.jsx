import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import CompanyDataExportCard from './CompanyDataExportCard';

const props = {
  API: '',
  companyId: 10,
  C: {text: '#111', textSec: '#666'},
  card: {},
  btnO: {},
  btnG: {},
};

beforeEach(() => {
  global.fetch = jest.fn(async (url, options = {}) => {
    if (options.method === 'POST') {
      return {ok: true, json: async () => ({id: 4, status: 'ready', downloadUrl: '/account/export/4/download'})};
    }
    if (String(url).endsWith('/download')) {
      return {ok: true, blob: async () => new Blob(['zip']), json: async () => ({})};
    }
    return {ok: true, json: async () => ({items: []})};
  });
  global.URL.createObjectURL = jest.fn(() => 'blob:archive');
  global.URL.revokeObjectURL = jest.fn();
});

test('director starts an export and then downloads the ready archive', async () => {
  render(<CompanyDataExportCard {...props} />);
  fireEvent.click(screen.getByRole('button', {name: 'Выгрузить все данные компании'}));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
    '/account/export',
    expect.objectContaining({method: 'POST', body: '{}'}),
  ));
  const headers = global.fetch.mock.calls.find((call) => call[1] && call[1].method === 'POST')[1].headers;
  expect(headers['X-Company-Id']).toBe('10');
  fireEvent.click(await screen.findByRole('button', {name: 'Скачать архив'}));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
    '/account/export/4/download',
    expect.any(Object),
  ));
});

test('a queued export shows the waiting text instead of a download', async () => {
  global.fetch = jest.fn(async (_url, options = {}) => {
    if (options.method === 'POST') {
      return {ok: true, json: async () => ({id: 8, status: 'queued', downloadUrl: null})};
    }
    return {ok: true, json: async () => ({items: []})};
  });
  render(<CompanyDataExportCard {...props} />);
  fireEvent.click(screen.getByRole('button', {name: 'Выгрузить все данные компании'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Готовим архив');
  expect(screen.queryByRole('button', {name: 'Скачать архив'})).toBeNull();
});
