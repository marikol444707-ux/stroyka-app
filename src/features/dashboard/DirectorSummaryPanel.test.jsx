import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import DirectorSummaryPanel from './DirectorSummaryPanel';

const summary = {
  status: 'ready',
  data: {
    available: true,
    historyCount: 1,
    metrics: [
      {key: 'cash', group: 'balances', label: 'Касса', amount: '60.00', count: 3, unit: 'RUB'},
      {key: 'payables', group: 'obligations', label: 'Кредиторка', amount: '150.00', count: 1, unit: 'RUB'},
      {key: 'budgetDeviation', group: 'deviations', label: 'Отклонение бюджета', amount: '-890.00', count: 1, unit: 'RUB'},
    ],
  },
};

test('director summary metrics open primary records and navigate to the source', () => {
  const onOpenMetric = jest.fn();
  const onOpenRecord = jest.fn();
  const record = {
    id: 31,
    type: 'supplier_invoice',
    documentType: 'Счёт поставщика',
    amount: '150.00',
    status: 'Частично оплачен',
    date: '2026-12-01',
    title: 'Счёт С-1 · Поставщик',
    href: {page: 'accounting', tab: 'incoming', documentId: 31},
  };
  const {rerender} = render(
    <DirectorSummaryPanel summaryState={summary} recordsState={{metric: '', status: 'idle'}} onOpenMetric={onOpenMetric} onOpenRecord={onOpenRecord}/>
  );
  fireEvent.click(screen.getByRole('button', {name: /Кредиторка/}));
  expect(onOpenMetric).toHaveBeenCalledWith('payables');
  rerender(
    <DirectorSummaryPanel
      summaryState={summary}
      recordsState={{metric: 'payables', status: 'ready', data: {matched: true, recordSum: '150.00', unit: 'RUB', records: [record]}}}
      onOpenMetric={onOpenMetric}
      onOpenRecord={onOpenRecord}
    />
  );
  fireEvent.click(screen.getByRole('button', {name: /Счёт С-1/}));
  expect(onOpenRecord).toHaveBeenCalledWith(record);
  expect(screen.getByText(/сходится с итогом/)).toBeInTheDocument();
});

test('director summary shows empty, company and error states', () => {
  const {rerender} = render(<DirectorSummaryPanel summaryState={{status: 'select-company'}}/>);
  expect(screen.getByText(/Выберите одну компанию/)).toBeInTheDocument();
  rerender(<DirectorSummaryPanel summaryState={{status: 'error', error: 'Недостаточно прав'}}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Недостаточно прав');
  rerender(
    <DirectorSummaryPanel
      summaryState={summary}
      recordsState={{metric: 'cash', status: 'empty', data: {records: []}}}
    />
  );
  expect(screen.getByText(/первичных записей нет/)).toBeInTheDocument();
});
