import React from 'react';
import { render, screen } from '@testing-library/react';
import AccountingPage from './AccountingPage';

jest.mock('./AccountingIncomingDocumentsPanel', () => () => <div data-testid="incoming-register"/>);
jest.mock('./AccountingSupplierDocumentsPanel', () => () => <div data-testid="supplierDocs-register"/>);
jest.mock('../features/supplier-payments/AccountingSupplierContracts', () => () => <div data-testid="supplier-contracts"/>);
jest.mock('./AccountingPaymentsPanel', () => () => <div data-testid="payments-register"/>);
jest.mock('../features/payments/CashDesk', () => props => <div data-testid="cash-register">{props.companyId}:{props.role}</div>);
jest.mock('./AccountingPerformerClosingPanel', () => () => <div data-testid="performerClosing-register"/>);
jest.mock('./AccountingSalaryPanel', () => () => <div data-testid="salary-register"/>);
jest.mock('./AccountingExpenseReportsPanel', () => () => <div data-testid="expenses-register"/>);
jest.mock('./AccountingSummaryPanel', () => () => <div data-testid="summary-register"/>);
jest.mock('../features/accounting-exception-checks/AccountingExceptionChecksPanel', () => () => <div data-testid="reconciliation-checks"/>);

test.each([
  ['incoming',/Входящие/],['supplierDocs',/Документы поставщиков/],['payments',/Платежи/],
  ['cash',/^Касса$/],['performerClosing',/Закрытие/],['salary',/Зарплата/],
  ['expenses',/Авансовые/],['summary',/Сводка/],
])('accountant dashboard tab %s resolves to the existing accounting page and tab', (accountingTab,label) => {
  const props = {
    accountingTab, user:{id:7,role:'бухгалтер'},
    companyContext:{mode:'company',selectedCompanyId:4,selectedCompany:{companyId:4,role:'бухгалтер'}},
    C:{}, btnO:{color:'green'}, btnG:{color:'gray'}, setAccountingTab:jest.fn(), setShowForm:jest.fn(),
    isLeadership:false, loadAuditLog:jest.fn(),
  };
  render(<AccountingPage {...props}/>);
  expect(screen.getByTestId(accountingTab+'-register')).toBeInTheDocument();
  expect(screen.getAllByTestId(/-register$/)).toHaveLength(1);
  expect(screen.getByRole('button',{name:label})).toHaveStyle({color:'green'});
  // Existing secondary tabs remain available.
  expect(screen.getByRole('button',{name:/Договоры/})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/Акты/})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/Обмен с 1С/})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'СБИС'})).toBeInTheDocument();
  if (accountingTab==='cash') expect(screen.getByTestId('cash-register')).toHaveTextContent('4:бухгалтер');
  if (accountingTab==='supplierDocs') expect(screen.getByTestId('supplier-contracts')).toBeInTheDocument();
  if (accountingTab==='summary') expect(screen.getByTestId('reconciliation-checks')).toBeInTheDocument();
  expect(props.setAccountingTab).not.toHaveBeenCalled();
  expect(props.setShowForm).not.toHaveBeenCalled();
});
