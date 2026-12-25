import React from 'react';
import {render, screen} from '@testing-library/react';
import AccountingContractsPanel from './AccountingContractsPanel';

const props = {
  C: {}, card: {}, inp: {}, btnO: {}, btnG: {}, btnB: {}, btnR: {},
  contracts: [{id: 7, masterId: 1, masterName: 'Иван', project: 'Объект', contractNumber: 'Д-7', companyId: 4}],
};

test('draft act stays a plan and does not create confirmed debt', () => {
  render(<AccountingContractsPanel {...props} interimActs={[
    {id: 10, companyId: 4, contractId: 7, masterId: 1, masterName: 'Иван', project: 'Объект', status: 'Новый', totalAmount: 80000, paidAmount: 0},
  ]}/>);
  expect(screen.queryByText(/80 000/)).toBeNull();
});

test('same name of another performer is not included by FIO match', () => {
  render(<AccountingContractsPanel {...props} interimActs={[
    {id: 11, companyId: 4, contractId: 8, masterId: 2, masterName: 'Иван', project: 'Объект', status: 'Подписан', totalAmount: 20000, paidAmount: 0},
    {id: 12, companyId: 4, contractId: 7, masterId: 1, masterName: 'Иван', project: 'Объект', status: 'Подписан', totalAmount: 50000, paidAmount: 0},
  ]}/>);
  expect(screen.getAllByText(/50 000/).length).toBeGreaterThan(0);
  expect(screen.queryByText(/20 000/)).toBeNull();
  expect(screen.queryByText(/70 000/)).toBeNull();
});
