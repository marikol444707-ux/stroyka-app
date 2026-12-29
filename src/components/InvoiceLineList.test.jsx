import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingIncomingDocumentsPanel from './AccountingIncomingDocumentsPanel';
import AccountingSupplierDocumentsPanel from './AccountingSupplierDocumentsPanel';

const receipt = (length, id = 1) => ({
  id, number: 'Н-' + id, supplierId: 8, supplierName: 'Тест', companyId: 2,
  project: 'Тестовый объект', accountingStatus: 'Нужно уточнение', photos: [],
  items: Array.from({ length }, (_, i) => ({ name: 'Позиция ' + (i + 1), quantity: 1, unit: 'шт', price: 10 })),
});
const common = { C: {}, supplierInvoices: [], suppliers: [], fileSrc: value => value };
const button = name => screen.getByRole('button', { name });
const more = () => {
  const next = button('Показать следующие позиции');
  next.focus();
  fireEvent.click(next);
};

test.each([false, true])('incoming lines can be read to the end and reset on close, controls=%s', withControls => {
  const invoice = receipt(25);
  const controls = row => withControls ? row.items.map(item => ({ ...item, canonicalName: 'Смета ' + item.name })) : [];
  const prefix = withControls ? 'Смета ' : '';
  render(<AccountingIncomingDocumentsPanel {...common} invoices={[invoice]} warehouseInvoiceEstimateControl={controls} />);
  fireEvent.click(button('Открыть'));
  expect(screen.getByText('Показано 12 из 25')).toBeInTheDocument();
  expect(screen.queryByText(prefix + 'Позиция 13')).toBeNull();
  more();
  expect(screen.getByText(prefix + 'Позиция 13').parentElement).toHaveFocus();
  expect(screen.getByText('Показано 24 из 25')).toBeInTheDocument();
  more();
  expect(screen.getByText(prefix + 'Позиция 25').parentElement).toHaveFocus();
  expect(screen.getAllByText(/Позиция \d+$/)).toHaveLength(25);
  expect(screen.queryByText('Показать следующие позиции')).toBeNull();
  fireEvent.click(button('Свернуть'));
  fireEvent.click(button('Открыть'));
  expect(screen.getByText('Показано 12 из 25')).toBeInTheDocument();
});

test('supplier documents show the 81st line on demand, without changing row order', () => {
  render(<AccountingSupplierDocumentsPanel {...common} invoices={[receipt(81)]} />);
  fireEvent.click(button(/Тест/));
  fireEvent.click(button('Открыть'));
  expect(button('Свернуть')).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Показано 80 из 81')).toBeInTheDocument();
  expect(screen.queryByText('Позиция 81')).toBeNull();
  more();
  expect(screen.getByText('Позиция 81').closest('tr')).toHaveFocus();
  expect(screen.getAllByText(/^Позиция \d+$/).map(node => node.textContent))
    .toEqual(receipt(81).items.map(item => item.name));
  expect(screen.queryByText('Показать следующие позиции')).toBeNull();
  fireEvent.click(button('Свернуть'));
  expect(button('Открыть')).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(button('Открыть'));
  expect(screen.getByText('Показано 80 из 81')).toBeInTheDocument();
  expect(screen.queryByText('Позиция 81')).toBeNull();
});

test('exactly one batch needs no extra control in either panel', () => {
  const { unmount } = render(<AccountingIncomingDocumentsPanel {...common} invoices={[receipt(12)]} />);
  fireEvent.click(button('Открыть'));
  expect(screen.getByText('Позиция 12')).toBeInTheDocument();
  expect(screen.queryByText('Показать следующие позиции')).toBeNull();
  unmount();
  render(<AccountingSupplierDocumentsPanel {...common} invoices={[receipt(80)]} />);
  fireEvent.click(button(/Тест/));
  fireEvent.click(button('Открыть'));
  expect(screen.getByText('Позиция 80')).toBeInTheDocument();
  expect(screen.queryByText('Показать следующие позиции')).toBeNull();
});
