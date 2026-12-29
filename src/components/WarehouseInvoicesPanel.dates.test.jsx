import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WarehouseInvoicesPanel from './WarehouseInvoicesPanel';

test.each([true, false])('дата складской накладной и поиск в обоих форматах, мобильный вид %s', async isMobile => {
  const row = { companyId: 2, supplierName: 'База', items: [], location: 'Основной склад' };
  const invoices = [
    { ...row, id: 1, number: 'А-2026-01-12', date: '2026-12-29T22:05:00-04:00' },
    { ...row, id: 2, number: 'Б-2', date: '31.12.2026', project: 'Цех', location: 'Цех' },
    { ...row, id: 3, number: 'В-3', date: null },
  ];
  render(<WarehouseInvoicesPanel C={{}} card={{}} inp={{}} isMobile={isMobile}
    newInvoice={{items: []}} suppliers={[]} projects={[]} materials={[]} invoices={invoices}
    warehouseInvoiceItems={inv => ({ items: inv.items })} isSupplyDeliveryInvoice={() => false} />);
  expect(screen.getByText('Накладная № А-2026-01-12')).toBeVisible();
  expect(screen.getByText('29.12.2026 · База · Основной склад')).toBeVisible();
  expect(screen.getByText('31.12.2026 · База · Цех')).toBeVisible();
  expect(screen.getByText('База · Основной склад')).toBeVisible();
  const search = screen.getByPlaceholderText(/Поиск: номер/);
  for (const value of ['29.12.2026', '2026-12-29']) {
    fireEvent.change(search, {target: {value}});
    await waitFor(() => expect(screen.queryByText('Накладная № Б-2')).toBeNull());
    expect(screen.getByText('Накладная № А-2026-01-12')).toBeVisible();
    fireEvent.change(search, {target: {value: ''}});
    expect(await screen.findByText('Накладная № Б-2')).toBeVisible();
  }
  expect(invoices[0].date).toBe('2026-12-29T22:05:00-04:00');
});
