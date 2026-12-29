import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import EmailQuotePage from './EmailQuotePage';

afterEach(() => {
  jest.restoreAllMocks();
});

test('sends an emailed quote without using the current login or editable quantities', async () => {
  const request = jest.spyOn(window, 'fetch')
    .mockResolvedValueOnce({ok: true, json: async () => ({
      number: 13, buyer: 'Учебная компания', lines: [{materialName: 'Цемент', quantity: 3, unit: 'кг'}],
    })})
    .mockResolvedValueOnce({ok: true, json: async () => ({
      ok: true, registrationPath: '/app#supplierInvite=ABCDEF1234567890ABCD',
    })});
  render(<EmailQuotePage token="synthetic-quote-link" />);
  fireEvent.change(await screen.findByLabelText('Цена за единицу: Цемент'), {target: {value: '12,50'}});
  fireEvent.change(screen.getByLabelText('Срок поставки, дней'), {target: {value: '2'}});
  fireEvent.change(screen.getByLabelText('Условия оплаты'), {target: {value: 'Постоплата'}});
  fireEvent.click(screen.getByRole('button', {name: 'Отправить КП'}));
  expect(await screen.findByRole('heading', {name: 'Предложение отправлено'})).toBeInTheDocument();
  expect(screen.getByRole('link', {name:'Зарегистрировать кабинет поставщика'}))
    .toHaveAttribute('href', '/app#supplierInvite=ABCDEF1234567890ABCD');
  expect(request).toHaveBeenCalledTimes(2);
  const [url, options] = request.mock.calls[1];
  expect(url).toMatch(/\/supplier-offers\/email-quote\/respond$/);
  expect(options.credentials).toBe('omit');
  expect(JSON.parse(options.body)).toEqual({
    token: 'synthetic-quote-link', prices: ['12.50'], deliveryDays: 2,
    paymentTerms: 'Постоплата', supplierMessage: '',
    vatIncluded: true,
  });
});

test('prompts to reopen the invitation when the link is missing', () => {
  render(<EmailQuotePage token="" />);
  expect(screen.getByRole('alert')).toHaveTextContent('Откройте ссылку из письма');
});
