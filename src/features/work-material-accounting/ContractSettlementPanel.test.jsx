import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ContractSettlementPanel from './ContractSettlementPanel';
import { useLedger } from './ledgerUi';

jest.mock('./ledgerUi', () => ({ useLedger: jest.fn(), formatMoney: String }));
jest.mock('./WorkSubmissionRecovery', () => () => null);
jest.mock('../uploads/useProtectedFileObjectUrl', () => () => ({ src: 'blob:local' }));

const props = { contract: { id: 4 }, companyContext: { selectedCompanyId: 2 }, user: { id: 7 }, C: {} };
const act = { id: 5, remainingAmount: 6, netAmount: 6, scanUrl: '/tenant-files/12/content', snapshot: { works: [] } };
const data = { canManage: true, canPay: true, acts: [act], eligibleWorks: [], fineAllocations: [] };
const submit = jest.fn();
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => screen.getByText('Сохранить оплату');

beforeEach(() => {
  submit.mockClear();
  useLedger.mockReturnValue({ data, submit });
});

test.each(['0', '-1', '6.01', '1.001', '1e0'])('rejects invalid payment %s before posting', amount => {
  render(<ContractSettlementPanel {...props} />);
  change(/Сумма оплаты/, amount);
  change(/Дата оплаты/, '2026-12-22');
  expect(save()).toBeDisabled();
  expect(submit).not.toHaveBeenCalled();
});

test('sends the displayed balance with a partial payment and previews the remaining debt', async () => {
  render(<ContractSettlementPanel {...props} />);
  change(/Сумма оплаты/, '2,01');
  change(/Дата оплаты/, '2026-12-22');
  expect(screen.getByText(/После оплаты/)).toHaveTextContent('3.99');
  fireEvent.click(save());
  await waitFor(() => expect(save()).toBeEnabled());
  expect(submit).toHaveBeenCalledWith('/brigade-payments', {
    contractId: 4, actId: 5, amount: '2.01', paidDate: '2026-12-22', expectedRemainingAmount: '6',
  });
});

test('a user allowed to create acts without payment rights cannot enter payments', () => {
  useLedger.mockReturnValue({ data: { ...data, canPay: false }, submit });
  render(<ContractSettlementPanel {...props} />);
  expect(screen.queryByText('Записать оплату')).toBeNull();
  expect(screen.getByText(/Сформировать акт/)).toBeInTheDocument();
});

test('preview lists only unacted accepted works and saved acts keep their journal rows', () => {
  useLedger.mockReturnValue({
    data: {
      ...data,
      eligibleWorks: [{ id: 21, description: 'Новая работа', room_name: 'Кухня', quantity: 2, unit: 'м2', execution_total: 10 }],
      acts: [{ ...act, snapshot: { periodFrom: '2026-12-01', periodTo: '2026-12-22', works: [{ id: 11 }, { id: 12 }] } }],
    },
    submit,
  });
  render(<ContractSettlementPanel {...props} />);
  expect(screen.getByText(/ещё не включены в акт/)).toBeInTheDocument();
  expect(screen.getByText(/Работы: 1/)).toBeInTheDocument();
  expect(screen.getByText(/работ: 2/)).toBeInTheDocument();
});

test('a new contract does not inherit the previous period or draft amount', () => {
  const view = render(<ContractSettlementPanel {...props} />);
  change(/Работы с даты/, '2026-12-22');
  change(/Сумма оплаты/, '2.01');
  view.rerender(<ContractSettlementPanel {...props} contract={{ id: 6 }} />);
  expect(screen.getByLabelText(/Работы с даты/)).toHaveValue('');
  expect(screen.getByLabelText(/Сумма оплаты/)).toHaveValue('6');
});

test('does not present a full-period calculation under a partial or reversed period', () => {
  render(<ContractSettlementPanel {...props} />);
  change(/Работы с даты/, '2026-12-22');
  expect(screen.queryByText(/Предварительный расчёт/)).toBeNull();
  change(/По дату/, '2026-12-21');
  expect(screen.getByRole('alert')).toHaveTextContent('Дата начала');
  expect(screen.queryByText(/Сформировать акт/)).toBeNull();
  expect(screen.getByText('Сохранённые акты')).toBeInTheDocument();
});

test('read-only view cannot submit payments even for a finance user', () => {
  render(<ContractSettlementPanel {...props} readOnly />);
  expect(screen.queryByText('Записать оплату')).toBeNull();
  expect(screen.queryByText(/Сформировать акт/)).toBeNull();
});

test('disputed tool deduction restores the full payable amount from the server preview', () => {
  useLedger.mockReturnValue({
    data: {
      ...data,
      acts: [],
      eligibleWorks: [{ id: 1, date: '2026-12-20', description: 'Работа', room_name: 'Комната', quantity: 1, unit: 'шт', execution_total: 10 }],
      grossAmount: 10,
      fineAmount: 0,
      netAmount: 10,
      fineAllocations: [],
      carryFineAmount: 0,
    },
    submit,
  });
  render(<ContractSettlementPanel {...props} />);
  expect(screen.getByText('К оплате').parentElement).toHaveTextContent('10');
  expect(screen.getByText('Штрафы').parentElement).toHaveTextContent('0');
});
