import React from 'react';
import { render, screen } from '@testing-library/react';
import SupplierCabinetPage from './SupplierCabinetPage';

const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items: [], nextCursor: null }) }));
});
afterEach(() => { global.fetch = originalFetch; });

const base = {
  API: '/api', C: {}, badge: () => ({}), user: { id: 7, role: 'поставщик' },
  supplierTab: 'documents', suppliers: [], supplierRequisites: {},
  inboxState: { status: 'ready', reload: jest.fn() },
};

it('shows each namesake buyer by company id and lists every linked receipt', () => {
  render(<SupplierCabinetPage {...base}
    supplyRequests={[
      { id: 1, companyId: 4, companyName: 'Снабжение' },
      { id: 2, companyId: 5, companyName: 'Снабжение' },
    ]}
    supplyDeliveries={[
      { id: 16, offerId: 70, requestId: 1, companyId: 4, supplierId: 7, materialName: 'Кабель', unit: 'м', shippedQuantity: 6, receivedQuantity: 6, status: 'Принято', waybillNumber: 'НК-6', returnedToSupplierQuantity: 1 },
      { id: 17, offerId: 70, requestId: 1, companyId: 4, supplierId: 7, materialName: 'Кабель', unit: 'м', shippedQuantity: 4, receivedQuantity: 4, status: 'Принято', waybillNumber: 'НК-4' },
      { id: 18, offerId: 71, requestId: 2, companyId: 5, supplierId: 7, materialName: 'Кабель', unit: 'м', shippedQuantity: 2, receivedQuantity: 2, status: 'Принято', waybillNumber: 'НК-5' },
    ]}
    supplierInvoices={[
      { id: 144, offerId: 70, requestId: 1, companyId: 4, supplierId: 7, invoiceNumber: 'СЧ-50', amount: 1000, paidAmount: 0, status: 'Утверждён', deliveryIds: [16, 17] },
      { id: 145, offerId: 71, requestId: 2, companyId: 5, supplierId: 7, invoiceNumber: 'СЧ-50', amount: 200, paidAmount: 0, status: 'Утверждён', deliveryIds: [18], deliveryId: 18, deliveryStatus: 'Принято', receivedQuantity: 2, deliveryUnit: 'м' },
    ]}
  />);
  expect(screen.getAllByText('Снабжение · №4').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Снабжение · №5').length).toBeGreaterThan(0);
  expect(screen.getByText(/Поставка №16/)).toBeInTheDocument();
  expect(screen.getByText(/Поставка №17/)).toBeInTheDocument();
  expect(screen.getByText(/Возвращено 1/)).toBeInTheDocument();
  expect(screen.getByText('По отдельным поставкам')).toBeInTheDocument();
  expect(screen.queryByText(/Поставка №18/)).not.toBeInTheDocument();
});

it('does not attach another company receipt that shares a request number', () => {
  render(<SupplierCabinetPage {...base}
    supplyRequests={[{ id: 1, companyId: 4, companyName: 'Снабжение' }]}
    supplyDeliveries={[
      { id: 21, offerId: 80, requestId: 1, companyId: 9, supplierId: 7, status: 'Принято', receivedQuantity: 3, unit: 'м' },
    ]}
    supplierInvoices={[
      { id: 201, offerId: 80, requestId: 1, companyId: 4, supplierId: 7, invoiceNumber: 'СЧ-1', amount: 10, paidAmount: 0, status: 'Утверждён', deliveryIds: [] },
    ]}
  />);
  expect(screen.getByText('отгрузка не найдена')).toBeInTheDocument();
  expect(screen.queryByText(/Принято: 3/)).not.toBeInTheDocument();
});
