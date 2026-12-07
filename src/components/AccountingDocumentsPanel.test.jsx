import React from 'react';
import { render, screen } from '@testing-library/react';
import AccountingDocumentsPanel from './AccountingDocumentsPanel';

function show(payments) {
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Объект" projects={[{ id: 1, companyId: 2, name: 'Объект' }]}
    projectPayments={payments.map(row => ({ ...row, projectName: 'Объект' }))}
    projectPlanDone={() => ({ done: 0 })} badge={() => null}
    materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [] })} />);
}

test.each(['Аванс', 'Оплата счёта', 'Оплата бригаде'])('document cost nets ledger reversal: %s', note => {
  show([{ sourceKind: 'supplier_payment_ledger', operationKind: 'payment', amount: 100, note },
    { sourceKind: 'supplier_payment_ledger', operationKind: 'reversal', amount: -100, note }]);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^0 ₽$/);
});

test('document cost counts a linked wagon delivery once', () => {
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Объект" projects={[{ id: 127, companyId: 2, name: 'Объект' }]}
    projectPlanDone={() => ({ done: 0 })} badge={() => null}
    materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [] })}
    ownExpenses={[{ projectName: 'Объект', amount: 15000, status: 'Возмещено' }]}
    manualExpenses={[
      { id: 15, project: 'Объект', amount: 15000, source: 'manual' },
      { id: 16, project: 'Объект', amount: 15000, source: 'own_expense', ownExpenseId: 4 },
    ]}
    projectPayments={[{
      projectName: 'Объект', amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор',
    }]} />);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^15 000 ₽$/);
});

test('document cost preserves legacy brigade and act expenses', () => {
  show([{ amount: 20, note: 'Оплата бригаде' }, { amount: 30, note: 'Выплата исполнителю по акту' }]);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^50 ₽$/);
});
