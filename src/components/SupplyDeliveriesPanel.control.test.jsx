import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SupplyDeliveriesPanel from './SupplyDeliveriesPanel';

const delivery = (id, changes = {}) => ({ id, materialName: `Материал ${id}`, unit: 'шт',
  shippedQuantity: 2, plannedQuantity: 2, status: 'В пути', ...changes });
const props = changes => ({ C: {}, badge: () => ({}), role: 'прораб',
  supplyDeliveries: [], supplyClaims: [], invoices: [], deliveryAiResultById: {},
  setReceivingDeliveryId: jest.fn(), setReceiveForm: jest.fn(), ...changes });

test('problem and timestamped receipts cannot be accepted again and stale receipt form is hidden', () => {
  render(<SupplyDeliveriesPanel {...props({ receivingDeliveryId: 1,
    supplyDeliveries: [delivery(1, { status: 'Проблема', receivedQuantity: 0, shortageQuantity: 2 }),
      delivery(2, { receivedAt: '2026-09-19T10:00:00', receivedQuantity: 1 })],
    receiveForm: { receivedQuantity: '2', qualityStatus: 'Принято' },
  })} />);
  expect(screen.queryByRole('button', { name: 'Принять' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Подтвердить фактическую приёмку' })).not.toBeInTheDocument();
  expect(screen.getByText('Принято: 0 шт · Недостача: 2 шт')).toBeInTheDocument();
});

test('working claims remain unresolved and resolved claims do not remove historical delivery problems', () => {
  render(<SupplyDeliveriesPanel {...props({ supplyDeliveries: [
    delivery(1, { status: 'Проблема' }), delivery(2, { status: 'Проблема' }), delivery(3),
  ], supplyClaims: [ { id: 1, deliveryId: 1, status: 'В работе' }, { id: 2, deliveryId: 2, status: 'Решена' } ] })} />);
  expect(screen.getByText('⚠️ Претензий: 1')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Показать поставки'), { target: { value: 'claims' } });
  expect(screen.getByText('Материал 1')).toBeInTheDocument();
  expect(screen.queryByText('Материал 2')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Показать поставки'), { target: { value: 'problem' } });
  expect(screen.getByText('Материал 2')).toBeInTheDocument();
  expect(screen.queryByText('Материал 3')).not.toBeInTheDocument();
});

test('pending filter reaches an older delivery immediately and paginates within the selected filter', () => {
  const rows = Array.from({ length: 9 }, (_, i) => delivery(i + 1, { status: 'Принято' }));
  rows.push(delivery(10));
  render(<SupplyDeliveriesPanel {...props({ supplyDeliveries: rows })} />);
  expect(screen.queryByText('Материал 10')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Показать поставки'), { target: { value: 'pending' } });
  expect(screen.getByText('Материал 10')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Показано поставок: 1 из 1');
  expect(screen.queryByRole('button', { name: /Показать ещё/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Показать поставки'), { target: { value: 'claims' } });
  expect(screen.getByText('По этому фильтру поставок нет.')).toBeInTheDocument();
});

test('pending delivery opens quantity acceptance only for an authorized role', () => {
  const p = props({ supplyDeliveries: [delivery(1)] });
  const view = render(<SupplyDeliveriesPanel {...p} />);
  fireEvent.click(screen.getByRole('button', { name: 'Принять' }));
  expect(screen.getByRole('button', { name: 'Подтвердить приёмку' })).toBeInTheDocument();
  expect(screen.getByLabelText('Количество Материал 1')).toHaveValue(2);
  expect(screen.queryByText('📷 Сканировать накладную / счёт')).not.toBeInTheDocument();
  expect(p.setReceivingDeliveryId).not.toHaveBeenCalled();
  expect(p.setReceiveForm).not.toHaveBeenCalled();
  view.rerender(<SupplyDeliveriesPanel {...p} role="бухгалтер" receivingDeliveryId={1} />);
  expect(screen.queryByRole('button', { name: 'Принять' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Подтвердить приёмку' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Подтвердить фактическую приёмку' })).not.toBeInTheDocument();
});

test('records a receipt only after confirming the quantity, without a scan', async () => {
  const receiveSupplyDelivery = jest.fn();
  const onReceiptConfirmed = jest.fn();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, invoiceId: 4 }) });
  render(<SupplyDeliveriesPanel {...props({
    receivingDeliveryId: 1,
    supplyDeliveries: [delivery(1)],
    receiveForm: { receivedQuantity: '2', qualityStatus: 'Принято', qualityNotes: '', photoUrl: '', claimDescription: '' },
    receiveSupplyDelivery,
    onReceiptConfirmed,
  })} />);
  expect(screen.queryByRole('button', { name: 'Подтвердить фактическую приёмку' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Принять' }));
  expect(screen.queryByText('📷 Сканировать накладную / счёт')).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(receiveSupplyDelivery).not.toHaveBeenCalled();
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить приёмку' }));
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual(expect.objectContaining({
    quantityAcceptance: true, physicalReceiptConfirmed: true, receivedQuantity: 2,
  }));
  expect(String(global.fetch.mock.calls[0][0])).toContain('/supply-deliveries/1/receive');
  expect(receiveSupplyDelivery).not.toHaveBeenCalled();
});

test('chief engineer may receive a pending site delivery only', () => {
  render(<SupplyDeliveriesPanel {...props({role:'главный_инженер', supplyDeliveries:[
    delivery(1,{project:'Объект'}), delivery(2,{project:'Основной склад'}),
    delivery(3), delivery(4,{project:'Объект',status:'Принято'}),
  ]})} />);
  expect(screen.getAllByRole('button',{name:'Принять'})).toHaveLength(1);
  expect(screen.queryByText('Принять товар')).toBeNull();
  fireEvent.click(screen.getByText('Принять'));
  expect(screen.getByLabelText('Куда принять')).toHaveValue('Объект');
  expect(screen.getByLabelText('Куда принять')).toBeDisabled();
  expect(screen.queryByText('Подтвердить приёмку')).toBeNull();
});

test('accountants can review deliveries without warehouse posting actions', () => {
  render(<SupplyDeliveriesPanel {...props({role:'бухгалтер',supplyDeliveries:[delivery(1)]})}/>);
  expect(screen.getByText('Материал 1')).toBeInTheDocument();
  expect(screen.queryByText('Принять товар')).toBeNull();
  expect(screen.queryByText('Принять')).toBeNull();
});

test('finds pending returns on older receipts without granting actions for another company', () => {
  const accepted = {status:'Принято', qualityStatus:'Принято', goodsReturnAvailable:true, companyId:2};
  const rows = Array.from({length:9}, (_,i)=>delivery(i+1,accepted));
  rows.push(delivery(10,{...accepted,pendingReturns:1}));
  rows.push(delivery(11,{...accepted,pendingReturns:1,companyId:3}));
  render(<SupplyDeliveriesPanel {...props({companyId:2,role:'бухгалтер',supplyDeliveries:rows})}/>);
  fireEvent.change(screen.getByLabelText('Показать поставки'),{target:{value:'returns'}});
  expect(screen.queryByText('Материал 1')).toBeNull();
  expect(screen.getByText('Материал 10')).toBeInTheDocument();
  expect(screen.getAllByText('Возврат поставщику')).toHaveLength(1);
});

test('a confirmed partial delivery without a saved shortage uses the quantity shipped, not the plan', () => {
  render(<SupplyDeliveriesPanel {...props({ supplyDeliveries: [
    delivery(8, {status: 'Принято', plannedQuantity: 20, shippedQuantity: 12, receivedQuantity: 10}),
  ] })} />);
  expect(screen.getByText('Принято: 10 шт · Недостача: 2 шт')).toBeInTheDocument();
});
