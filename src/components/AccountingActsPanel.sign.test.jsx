import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AccountingActsPanel from './AccountingActsPanel';

jest.mock('../utils/checkedWrite', () => ({
  checkedWrite: jest.fn(async () => true),
}));

const { checkedWrite } = require('../utils/checkedWrite');

const props = {
  C: {}, card: {}, inp: {}, btnO: {}, btnG: {}, btnB: {}, btnR: {}, badge: () => ({}),
  listSearch: '', matchSearch: () => true, workJournal: [], unexpectedWorksList: [],
  isApprovedEstimateChangeStatus: () => false, isFinanceRole: () => true,
  showPreview: () => {}, buildActContent: () => '', fileSrc: url => url,
  uploadPhoto: async () => '/signed.pdf', refreshData: jest.fn(async () => {}),
  deleteInterimAct: () => {}, brigadeContracts: [],
};

beforeEach(() => {
  checkedWrite.mockReset();
  checkedWrite.mockResolvedValue(true);
  props.refreshData.mockClear();
});

test('an unpaid act with a signed scan can be confirmed without the first payment', async () => {
  render(<AccountingActsPanel {...props} interimActs={[{
    id: 4, masterName: 'Иван', project: 'Школа', workPackage: 'Основная',
    periodStart: '2026-12-01', periodEnd: '2026-12-31', status: 'Новый',
    totalAmount: 80000, paidAmount: 0, remainingAmount: 80000, scanUrl: '/signed.pdf',
  }]} />);
  expect(screen.getByText(/План:/)).toBeInTheDocument();
  expect(screen.queryByText(/Недоплата/)).toBeNull();
  fireEvent.click(screen.getByText('Подписать'));
  await waitFor(() => expect(checkedWrite).toHaveBeenCalledWith(
    expect.stringContaining('/interim-acts/4'),
    expect.objectContaining({ body: JSON.stringify({ status: 'Подписан' }) }),
  ));
  await waitFor(() => expect(props.refreshData).toHaveBeenCalledWith('accounting', {afterWrite: true}));
});

test('status filter keeps a signed unpaid act visible as confirmed debt', () => {
  render(<AccountingActsPanel {...props} interimActs={[
    { id: 4, masterName: 'Иван', project: 'Школа', status: 'Новый', totalAmount: 80000, paidAmount: 0, remainingAmount: 80000 },
    { id: 5, masterName: 'Иван', project: 'Школа', status: 'Подписан', totalAmount: 80000, paidAmount: 0, remainingAmount: 80000, scanUrl: '/signed.pdf' },
  ]} />);
  fireEvent.change(screen.getByLabelText('Фильтр статуса акта'), { target: { value: 'signed' } });
  expect(screen.getByText(/Акт №5/)).toBeInTheDocument();
  expect(screen.queryByText(/Акт №4/)).toBeNull();
  expect(screen.getByText(/Недоплата/)).toBeInTheDocument();
});
