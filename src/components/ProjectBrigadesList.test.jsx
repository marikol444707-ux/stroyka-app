import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectBrigadesList from './ProjectBrigadesList';

const contracts = [
  {id: 1, projectName: 'Лицей', brigadeName: 'Бригада Север', contractorType: 'ИП', status: 'Подписан'},
  {id: 2, projectName: 'Лицей', brigadeName: 'Бригада Север', contractorType: 'ИП', status: 'Аннулирован'},
  {id: 3, projectName: 'Лицей', brigadeName: 'Бригада Юг', contractorType: 'ГПХ', status: 'Черновик'},
];

const props = {
  projectName: 'Лицей', canCancelDraft: true, brigadeContracts: contracts, openBrigadeContract: jest.fn(),
  setBrigadeContracts: jest.fn(), C: {}, card: {}, btnR: {},
};

it('shows current contracts without historical duplicates and keeps history accessible', () => {
  render(<ProjectBrigadesList {...props} />);
  expect(screen.getAllByText('Бригада Север')).toHaveLength(1);
  expect(screen.queryByText('Бригада Юг')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: /История и черновики/}));
  expect(screen.getAllByText('Бригада Север')).toHaveLength(1);
  expect(screen.getByText('Бригада Юг')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Скрыть историю'}));
  expect(screen.queryByText('Бригада Юг')).not.toBeInTheDocument();
});

it('does not hide a draft when annulment fails on the server', async () => {
  const oldFetch = global.fetch;
  const oldConfirm = window.confirm;
  global.fetch = jest.fn().mockResolvedValue({ok: false, json: async () => ({detail: 'Нет прав'})});
  window.confirm = jest.fn(() => true);
  try {
    render(<ProjectBrigadesList {...props} />);
    fireEvent.click(screen.getByRole('button', {name: /История и черновики/}));
    fireEvent.click(screen.getByRole('button', {name: 'Аннулировать черновик Бригада Юг'}));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Нет прав'));
    expect(props.setBrigadeContracts).not.toHaveBeenCalled();
  } finally {
    global.fetch = oldFetch;
    window.confirm = oldConfirm;
  }
});

it('keeps a way back when the last historical contract changes status', () => {
  const draft = {id: 4, projectName: 'Лицей', brigadeName: 'Новая бригада', contractorType: 'ИП', status: 'Черновик'};
  const {rerender} = render(<ProjectBrigadesList {...props} brigadeContracts={[draft]} />);
  fireEvent.click(screen.getByRole('button', {name: /История и черновики/}));
  rerender(<ProjectBrigadesList {...props} brigadeContracts={[{...draft, status: 'Подписан'}]} />);

  expect(screen.getByRole('button', {name: 'Скрыть историю'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Скрыть историю'}));
  expect(screen.getByText('Новая бригада')).toBeInTheDocument();
});

it('shows paid net after a fine with no fictitious outstanding gross amount', () => {
  render(<ProjectBrigadesList {...props} brigadeContracts={[{...contracts[0], settlementVersion: 2,
    doneAmount: 10000, paidAmount: 8000,
    settlementSummary: {netAmount: 8000, fineAmount: 2000, paidAmount: 8000, remainingAmount: 0}}]} />);
  expect(screen.getByText('По актам: 8 000,00 ₽')).toBeInTheDocument();
  expect(screen.queryByText('Остаток: 2 000,00 ₽')).not.toBeInTheDocument();
});

it('sums each contract debt without offsetting another contract advance', () => {
  render(<ProjectBrigadesList {...props} brigadeContracts={[
    {...contracts[0], doneAmount: 1000, paidAmount: 2000},
    {...contracts[0], id: 7, brigadeName: 'Вторая бригада', doneAmount: 1000, paidAmount: 0},
  ]} />);
  expect(screen.getByText('Остаток').parentElement).toHaveTextContent('1 000,00 ₽');
});


it('separates preview amounts of drafts from the active contract balance', () => {
  render(<ProjectBrigadesList {...props} brigadeContracts={[
    {...contracts[2], doneAmount:1764, paidAmount:0},
    {...contracts[1], doneAmount:9000, paidAmount:1000},
  ]} />);
  expect(screen.getByText('Всего к оплате бригадам').parentElement).toHaveTextContent('0,00 ₽');
  expect(screen.getByText('Черновики · 1:')).toHaveTextContent('1 764,00 ₽');
  expect(screen.getByText(/Сумму к выплате подтверждают документы/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:/История и черновики/}));
  expect(screen.getByText('Предварительно: 1 764,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('Сумма по записи: 9 000,00 ₽')).toBeInTheDocument();
  expect(screen.queryByText('К оплате: 1 764,00 ₽')).not.toBeInTheDocument();
});

it('does not present an unknown draft settlement as zero or change active totals', () => {
  render(<ProjectBrigadesList {...props} brigadeContracts={[
    {...contracts[0], doneAmount:2000, paidAmount:500},
    {...contracts[2], settlementVersion:2, settlementSummary:{needsReconciliation:true}},
  ]} />);
  expect(screen.getByText('Всего к оплате бригадам').parentElement).toHaveTextContent('2 000,00 ₽');
  expect(screen.getByText('Остаток').parentElement).toHaveTextContent('1 500,00 ₽');
  expect(screen.getByText('Черновики · 1:')).toHaveTextContent('—');
});

it('does not expose draft amounts to a role without settlement visibility', () => {
  render(<ProjectBrigadesList {...props} showSettlement={false} brigadeContracts={[
    {...contracts[2], doneAmount:1764, paidAmount:0},
  ]} />);
  expect(screen.queryByText(/Черновики · 1:/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:/История и черновики/}));
  expect(screen.getByText('Бригада Юг')).toBeInTheDocument();
  expect(screen.queryByText(/1 764/)).not.toBeInTheDocument();
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
