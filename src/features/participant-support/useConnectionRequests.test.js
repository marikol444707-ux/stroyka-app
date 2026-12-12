import {renderHook, waitFor} from '@testing-library/react';
import useConnectionRequests, {readConnectionResponse} from './useConnectionRequests';

test('an HTML page is explained without a raw parse error', async () => {
  await expect(readConnectionResponse({
    headers: {get: () => 'text/html'},
    text: async () => '<!doctype html><html><body>app</body></html>',
  })).rejects.toThrow(/Список подключений сейчас недоступен/);
  await expect(readConnectionResponse({
    headers: {get: () => 'text/html'},
    text: async () => '<!doctype html>',
  })).rejects.not.toThrow(/Unexpected token/);
});

test('the buyer connection screen shows the plain message when the server returns a page', async () => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    headers: {get: () => 'text/html; charset=utf-8'},
    text: async () => '<!doctype html><html></html>',
  }));
  const {result} = renderHook(() => useConnectionRequests('/supplier/connection-requests', '15:поставщик'));
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.loadError).toMatch(/Список подключений сейчас недоступен/);
  expect(result.current.loadError).not.toMatch(/Unexpected token|</);
});
