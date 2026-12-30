import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import UnifiedReceiptReview from './UnifiedReceiptReview';

const response = data => ({ok: true, json: async () => data});

beforeEach(() => { global.fetch = jest.fn(); });
afterEach(() => jest.restoreAllMocks());

test('receipt window shows the saved destination and lets supply officer choose the main warehouse', async () => {
  const done = jest.fn();
  fetch.mockResolvedValue(response({ok: true, invoiceId: 9, delivery: {id: 21}}));
  render(<UnifiedReceiptReview API="/api" role="снабженец" scan={{
    companyId: 2,
    delivery: {id: 21, materialName: 'Цемент', unit: 'кг', shippedQuantity: 10, project: 'Объект 3', deliveryWarehouseTarget: 'object'},
    parsed: {documentType: 'waybill', items: [{name: 'Цемент', unit: 'кг', quantity: 10}]},
    originalUrls: [],
    location: 'Объект 3',
  }} onConfirmed={done} />);
  expect(screen.getByText(/Куда доставить/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Куда доставить'), {target: {value: 'main'}});
  fireEvent.click(screen.getByRole('button', {name: 'Подтвердить приёмку'}));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(expect.objectContaining({
    deliveryWarehouseTarget: 'main', receivedQuantity: 10,
  }));
});

test('foreman confirms the saved destination without sending a change', async () => {
  const done = jest.fn();
  fetch.mockResolvedValue(response({ok: true, invoiceId: 9, delivery: {id: 22}}));
  render(<UnifiedReceiptReview API="/api" role="прораб" scan={{
    companyId: 2,
    delivery: {id: 22, materialName: 'Цемент', unit: 'кг', shippedQuantity: 4, project: 'Объект 3', deliveryWarehouseTarget: 'object'},
    parsed: {documentType: 'waybill', items: [{name: 'Цемент', unit: 'кг', quantity: 4}]},
    originalUrls: [],
    location: 'Объект 3',
  }} onConfirmed={done} />);
  fireEvent.click(screen.getByRole('button', {name: 'Подтвердить приёмку'}));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(JSON.parse(fetch.mock.calls[0][1].body).deliveryWarehouseTarget).toBeUndefined();
});

test('foreman sees the main warehouse destination without a selector', () => {
  render(<UnifiedReceiptReview API="/api" role="прораб" scan={{
    delivery: {id: 22, materialName: 'Цемент', unit: 'кг', shippedQuantity: 4, project: 'Объект 3', deliveryWarehouseTarget: 'main'},
    parsed: {documentType: 'waybill', items: [{name: 'Цемент', unit: 'кг', quantity: 4}]},
    originalUrls: [],
    location: 'Объект 3',
  }} />);
  expect(screen.getByText('Куда доставить: Основной склад')).toBeInTheDocument();
  expect(screen.queryByLabelText('Куда доставить')).not.toBeInTheDocument();
  expect(screen.getByText(/оприходован: Основной склад/)).toBeInTheDocument();
});
