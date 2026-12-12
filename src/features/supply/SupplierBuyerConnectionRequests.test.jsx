import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import SupplierBuyerConnectionRequests from './SupplierBuyerConnectionRequests';

test('a signed-in supplier sends an invite code to join another company', async () => {
  global.fetch = jest.fn(async (url, options = {}) => {
    if (String(url).includes('/invite-redemptions')) {
      expect(options.method).toBe('POST');
      expect(JSON.parse(options.body)).toEqual({code: 'ABC123'});
      return {ok: true, json: async () => ({ok: true}), text: async () => '{"ok":true}', headers: {get: () => 'application/json'}};
    }
    return {ok: true, json: async () => ({items: []}), text: async () => '{"items":[]}', headers: {get: () => 'application/json'}};
  });
  render(<SupplierBuyerConnectionRequests API="/api" user={{id: 3, role: 'поставщик'}} />);
  fireEvent.change(screen.getByLabelText('Код приглашения другой фирмы'), {target: {value: 'ABC123'}});
  fireEvent.click(screen.getByRole('button', {name: 'Подключить фирму'}));
  expect(await screen.findByText('Компания подключена к вашему кабинету.')).toBeInTheDocument();
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url).includes('/invite-redemptions'))).toBe(true));
});
