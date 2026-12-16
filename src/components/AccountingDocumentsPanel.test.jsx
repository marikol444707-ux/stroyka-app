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
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽$/);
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
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^15 000,00 ₽$/);
});

test('object fact keeps one wagon delivery when the stored name differs from the card', () => {
  const project = { id: 127, companyId: 2, name: 'Анатолий фасад остров мира', budget: 3960000 };
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject={project.name} projects={[project]}
    projectPlanDone={() => ({ done: 0 })} badge={() => null}
    materialControlSummaryForProject={() => ({ outsideRows: [], stockMismatchRows: [], toBuyRows: [], planSum: 0 })}
    ownExpenses={[{
      companyId: 2, projectId: 127, projectName: 'Анатолий фасад остров мира ',
      amount: 15000, status: 'Возмещено', employeeName: 'Директор', description: 'Доставка вагона.',
    }]}
    manualExpenses={[
      { id: 15, companyId: 2, projectId: 127, project: 'Анатолий фасад остров мира ',
        amount: 15000, category: 'delivery', note: 'Доставка лесов и вагона', source: 'manual', addedBy: 'Директор' },
      { id: 16, companyId: 2, projectId: 127, project: 'Анатолий фасад остров мира ',
        amount: 15000, source: 'own_expense', ownExpenseId: 4 },
    ]}
    projectPayments={[{
      companyId: 2, projectName: project.name, amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор', date: '2026-12-07',
    }]} />);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^15 000,00 ₽$/);
  expect(screen.getByText(/прямые расходы \(15 000,00 ₽\)/)).toBeInTheDocument();
  expect(screen.getByText(/платежный журнал \(0,00 ₽\)/)).toBeInTheDocument();
  expect(screen.getByText(/возмещения \(15 000,00 ₽\)/)).toBeInTheDocument();
});

test('document cost preserves legacy brigade and act expenses', () => {
  show([{ amount: 20, note: 'Оплата бригаде' }, { amount: 30, note: 'Выплата исполнителю по акту' }]);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent(/^50,00 ₽$/);
});

test('документы используют те же категории и закрытие по актам, что финансовая вкладка', () => {
  const project = {id: 7, companyId: 2, name:'Секция', signedActSummary:{count:1,total:333.33}, estimateSummary:{budget:833.33}};
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Секция" projects={[project]} expByCategory={() => ({works:333.33})}
    projectPayments={[{projectId:7,companyId:2,amount:1500},{projectId:8,companyId:3,amount:333.33}]}
    projectPaymentInAmount={p=>p.amount} projectPlanDone={()=>({done:0})} badge={() => null}
    materialControlSummaryForProject={() => ({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})} />);
  expect(screen.getByText('Факт расходов').parentElement.querySelector('b')).toHaveTextContent('333,33 ₽');
  expect(screen.getByText('Прибыль').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽$/);
  expect(screen.getByText('Бюджет (договор)').parentElement.querySelector('b')).toHaveTextContent('833,33 ₽');
});

test('daily proof is distinct from the paid act for the same work', () => {
  const row = {companyId:2, project:'Секция', masterName:'Бригадир', totalAmount:800};
  const preview = jest.fn();
  render(<AccountingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    accountingDocProject="Секция" projects={[{id:7, name:'Секция', companyId:2}]}
    projectPlanDone={()=>({done:0})} badge={()=>null} buildActContent={a=>a.id} showPreview={preview}
    interimActs={[{...row,id:1,sourceType:'daily_work'}, {...row,id:2,status:'Оплачен'},
      {...row,companyId:3,id:3,sourceType:'daily_work'}]}
    materialControlSummaryForProject={()=>({outsideRows:[],stockMismatchRows:[],toBuyRows:[]})} />);
  expect(screen.getByText(/Оплата по отдельному акту/)).toBeVisible();
  expect(screen.getByText('Оплачен')).toBeVisible();
  expect(screen.queryByText(/№3/)).toBeNull();
  screen.getByRole('button',{name:'Дневной отчёт №1'}).click();
  expect(preview).toHaveBeenCalledWith(1,'Дневной отчёт');
  screen.getByRole('button',{name:'Акт №2'}).click();
  expect(preview).toHaveBeenCalledWith(2,'Акт');
});
