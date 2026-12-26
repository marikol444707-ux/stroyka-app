import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { registryCsv, registryWorkbook } from './RegistryExcel';
import AccountingPaymentsPanel from './AccountingPaymentsPanel';

const mockRegistry = jest.fn();
jest.mock('./RegistryExcel', () => ({
  ...jest.requireActual('./RegistryExcel'),
  __esModule: true,
  default: props => { mockRegistry(props); return null; },
}));

const issue = {
  id: 7, companyId: 2, projectId: 10, projectName: 'Секция', paymentKind: 'expense',
  amount: 100000, spentAmount: 40000, returnedAmount: 15000, givenTo: 'Сотрудник',
};
function renderPayments(payments) {
  render(<AccountingPaymentsPanel C={{}} card={{}} projects={[{id:10,companyId:2,name:'Секция'}]}
    accountablePayments={payments} listSearch="" matchSearch={() => true}
    expandedProject={'pay-' + JSON.stringify([2, 'project', 10])} />);
}

test('FIN-10 distinguishes outflow from spend and remaining funds without counting receipts twice', () => {
  renderPayments([issue]);
  expect(screen.queryByText('Расходов оплачено')).toBeNull();
  expect(screen.getByText('Выплаты и прямые расходы').parentElement).toHaveTextContent('85 000,00 ₽');
  const group = screen.getByRole('button', { name: /Секция/ });
  expect(group).toHaveTextContent('Отток по подотчёту 85 000,00 ₽');
  expect(group).toHaveTextContent('Потрачено 40 000,00 ₽');
  expect(group).toHaveTextContent('Остаток 45 000,00 ₽');
  expect(group).toHaveTextContent('-85 000,00 ₽');
  fireEvent.click(screen.getByText(/Подотчётные/));
  expect(screen.getByText(/Сотрудник/).parentElement).toHaveTextContent('Потрачено 40 000,00 ₽');
});

test('FIN-10 excludes salary advances and unclassified issues from expense reports and exports numeric values', () => {
  renderPayments([issue, {...issue,id:8,amount:30.50,returnedAmount:10.25,spentAmount:20},
    {...issue,id:9,paymentKind:'salary_advance'}, {...issue,id:10,paymentKind:null}]);
  const group = screen.getByRole('button', { name: /Секция/ });
  expect(group).toHaveTextContent('Отток по подотчёту 85 020,25 ₽');
  expect(group).toHaveTextContent('Потрачено 40 020,00 ₽');
  expect(group).toHaveTextContent('Остаток 45 000,25 ₽');
  const { columns, rows, moneyFrom } = mockRegistry.mock.calls.at(-1)[0];
  const data = rows();
  expect(columns.slice(7)).toEqual(['Выплаты и прямые расходы, ₽', 'Долг, ₽', 'Потрачено из подотчёта, ₽', 'Остаток подотчёта, ₽']);
  const csv = registryCsv(columns,data,moneyFrom);
  expect(csv).toContain('"85000,00";"";"40000,00";"45000,00"');
  const sheet = registryWorkbook(require('xlsx'), 'Тест', columns, data, moneyFrom).Sheets['Тест'];
  expect([sheet.H2.v, sheet.J2.v, sheet.K2.v]).toEqual([85000,40000,45000]);
  expect([sheet.J4,sheet.K4,sheet.J5,sheet.K5]).toEqual([undefined,undefined,undefined,undefined]);
});
