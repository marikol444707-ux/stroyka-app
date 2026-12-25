import React from 'react';
import {render, screen, waitFor} from '@testing-library/react';
import AccountingSalaryPanel from './AccountingSalaryPanel';
import { daysInMonth, daysInMonthFor, timesheetMapFromRows } from '../utils/appRuntimeUtils';

const timesheet = timesheetMapFromRows(
  daysInMonthFor('2026-12').slice(0, 20).map(day => ({ staffId: 100, day })),
);

test('hourly salary uses confirmed hours instead of the bare rate', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({
    companyId: 4, month: '2026-12', rows: [{staffId: 100, amount: 0, state: 'checked'}],
  })}));
  render(<AccountingSalaryPanel C={{}} card={{}} inp={{}} salaryEdits={{}} payrollExtras={{}}
    piecework={[]} listSearch="" matchSearch={() => true} salaryMonth="2026-12"
    companyContext={{mode: 'company', selectedCompanyId: 4}}
    staff={[{id: 100, companyId: 4, name: 'Иван', salary: 500, payType: 'почасово', employmentType: 'Штат'}]}
    timesheet={timesheet} daysInMonth={daysInMonth} salaryPayments={[]} />);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByText('Начислено').parentElement.querySelector('b')).toHaveTextContent('80 000,00 ₽');
});

test('hourly salary from December marks is zero after switching to January', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({
    companyId: 4, month: '2027-01', rows: [{staffId: 100, amount: 0, state: 'checked'}],
  })}));
  render(<AccountingSalaryPanel C={{}} card={{}} inp={{}} salaryEdits={{}} payrollExtras={{}}
    piecework={[]} listSearch="" matchSearch={() => true} salaryMonth="2027-01"
    companyContext={{mode: 'company', selectedCompanyId: 4}}
    staff={[{id: 100, companyId: 4, name: 'Иван', salary: 500, payType: 'почасово', employmentType: 'Штат'}]}
    timesheet={timesheet} daysInMonth={daysInMonth} salaryPayments={[]} />);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByText('Начислено').parentElement.querySelector('b')).toHaveTextContent('0,00 ₽');
});

test('registry and journal accruals for different works are summed once each', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({
    companyId: 4, month: '2026-12', rows: [{staffId: 11, amount: 0, state: 'checked'}],
  })}));
  render(<AccountingSalaryPanel C={{}} card={{}} inp={{}} salaryEdits={{}} payrollExtras={{}}
    salaryMonth="2026-12" companyContext={{mode: 'company', selectedCompanyId: 4}}
    matchSearch={() => true} listSearch=""
    staff={[{id: 11, companyId: 4, name: 'Исполнитель', role: 'мастер', payType: 'сдельно', salary: 0}]}
    interimActs={[{id: 3, companyId: 4, masterId: 11, status: 'Подписан', totalAmount: 50000, periodEnd: '2026-12-12', workJournalIds: [11]}]}
    piecework={[
      {companyId: 4, id: 1, staffId: 11, date: '2026-12-12', workJournalId: 11, total: 50000},
      {companyId: 4, id: 2, staffId: 11, date: '2026-12-13', workJournalId: 12, total: 30000},
    ]} salaryPayments={[]} />);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByText('Начислено').parentElement.querySelector('b')).toHaveTextContent('80 000,00 ₽');
});
