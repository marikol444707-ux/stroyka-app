import React, {useState} from 'react';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import SupplierInvoiceContractChoice from './SupplierInvoiceContractChoice';

const flag = 'REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED';
let oldFlag, oldFetch;
beforeEach(() => { oldFlag = process.env[flag]; process.env[flag] = 'true'; oldFetch = global.fetch; });
afterEach(() => { global.fetch = oldFetch; if (oldFlag === undefined) delete process.env[flag]; else process.env[flag] = oldFlag; });

const contract = (id, number) => ({
  id, companyId: 1, supplierId: 5, version: 1, status: 'reviewed', number, date: '2026-09-15',
  sourceFileId: 9, snapshot: {number, date: '2026-09-15', paymentTerms: 'По счёту',
    buyer: {fullName: 'Buyer', companyId: 1}, payer: {fullName: 'Buyer', companyId: 1}},
});

function Form() {
  const [id, setId] = useState(null);
  return <>
    <SupplierInvoiceContractChoice API="/api" userId={3} companyId={1} supplierId={5} onChange={setId}/>
    <output data-testid="chosen">{id || 'none'}</output>
  </>;
}

test('one checked supplier contract is selected automatically for a manual invoice', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({companyId: 1, supplierId: 5, items: [contract(15, 'Д1')]})}));
  render(<Form/>);
  await waitFor(() => expect(screen.getByTestId('chosen').textContent).toBe('15'));
  expect(screen.getByText('Договор выбран автоматически.')).toBeInTheDocument();
  expect(screen.getByText(/15\.09\.2026/)).toBeInTheDocument();
  expect(screen.getByText('Условия оплаты: По счёту')).toBeInTheDocument();
});

test('several contracts require a manual choice', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({companyId: 1, supplierId: 5, items: [contract(15, 'Д1'), contract(16, 'Д2')]})}));
  render(<Form/>);
  fireEvent.click(await screen.findByRole('button', {name: 'Договор № Д2'}));
  await waitFor(() => expect(screen.getByTestId('chosen').textContent).toBe('16'));
  expect(screen.getByText('Договор подключён.')).toBeInTheDocument();
  expect(screen.queryByText('Договор выбран автоматически.')).not.toBeInTheDocument();
});

test('no contracts still lets the invoice stay unbound', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({companyId: 1, supplierId: 5, items: []})}));
  render(<Form/>);
  expect(await screen.findByText('Проверенных договоров у этого поставщика нет. Счёт можно сохранить без договора.')).toBeInTheDocument();
  expect(screen.getByTestId('chosen').textContent).toBe('none');
});

test('disabled bindings hide the manual contract choice', () => {
  process.env[flag] = 'false';
  global.fetch = jest.fn();
  render(<Form/>);
  expect(screen.queryByText('Договор для счёта')).not.toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});
