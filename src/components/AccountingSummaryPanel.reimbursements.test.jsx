import {render,screen} from '@testing-library/react';
import AccountingSummaryPanel from './AccountingSummaryPanel';
import {projectPaymentIncomingAmount} from '../utils/projectPaymentUtils';

const expense = {id:1, companyId:2, amount:60000, status:'Возмещено'};
const payment = {id:5, companyId:2, ownExpenseId:3, note:'Возмещение', amount:-40000};
function show(ownExpenses, projectPayments) {
  render(<AccountingSummaryPanel C={{}} projects={[]} invoices={[]} card={{}}
    projectPaymentInAmount={projectPaymentIncomingAmount} {...{ownExpenses,projectPayments}}/>);
}
const value = label => screen.getByText(label).parentElement.querySelector('b');
const reimbursements = () => value('Возмещено сотрудникам');

test('FIN-04: independent reimbursements from the receipt list and payments add up', () => {
  show([expense],[payment]);
  expect(reimbursements()).toHaveTextContent(/^100 000,00 ₽$/);
  expect(value('Платежи по журналу')).toHaveTextContent(/^40 000,00 ₽$/);
});

test('FIN-04: the same operation in both lists and overlapping pages counts once', () => {
  const linked = {...payment, ownExpenseId:1, amount:-60000};
  show([expense,expense],[linked,{...linked,id:'5'}]);
  expect(reimbursements()).toHaveTextContent(/^60 000,00 ₽$/);
  expect(value('Платежи по журналу')).toHaveTextContent(/^60 000,00 ₽$/);
});

test('equal amounts and equal local ids across companies are independent', () => {
  show([expense],[{...payment, companyId:9, ownExpenseId:1, amount:-60000}]);
  expect(reimbursements()).toHaveTextContent(/^120 000,00 ₽$/);
});

test('two equal payments with separate transaction ids count twice even against one receipt', () => {
  const first = {...payment,ownExpenseId:1,amount:-30000,note:'Частичная выплата'};
  show([expense],[first,{...first,id:6}]);
  expect(reimbursements()).toHaveTextContent(/^60 000,00 ₽$/);
  expect(screen.queryByText('Прочие выплаты')).toBeNull();
});

test('receipt and payment ids from different tables cannot be matched to one another', () => {
  show([expense],[{...payment,id:1,ownExpenseId:9,amount:-60000}]);
  expect(reimbursements()).toHaveTextContent(/^120 000,00 ₽$/);
});

test('an unidentified legacy receipt is flagged instead of being added to a possible duplicate', () => {
  show([{...expense,id:null}],[payment]);
  expect(reimbursements()).toHaveTextContent(/^40 000,00 ₽$/);
  expect(screen.getByText(/Чеки без идентификатора/)).toBeInTheDocument();
});

test('supplier operation, payment, reversal and receipt ids have independent meanings', () => {
  const supplier = {id:6,companyId:2,sourceKind:'supplier_payment_ledger',operationId:5,amount:30000};
  show([expense],[payment,supplier,{...supplier,id:7},{...supplier,id:8,operationId:9,amount:-10000,operationKind:'refund'}]);
  expect(reimbursements()).toHaveTextContent(/^100 000,00 ₽$/);
  expect(value('Оплачено поставщикам')).toHaveTextContent(/^20 000,00 ₽$/);
  expect(value('Платежи по журналу')).toHaveTextContent(/^60 000,00 ₽$/);
});

test('a document aggregate cannot override a net zero or a lower payment journal', () => {
  const supplier = {companyId:2,sourceKind:'supplier_payment_ledger',amount:60000};
  render(<AccountingSummaryPanel C={{}} projects={[]} invoices={[]} card={{}}
    projectPaymentInAmount={projectPaymentIncomingAmount}
    supplierInvoices={[{paidAmount:60000}]} brigadeContracts={[{paidAmount:60000}]}
    projectPayments={[{...supplier,id:1,operationId:10},
      {...supplier,id:2,amount:-60000,operationId:11,operationKind:'refund'},
      {id:3,companyId:2,amount:40000,note:'Оплата бригаде'}]}/>);
  expect(value('Оплачено поставщикам')).toHaveTextContent(/^0,00 ₽$/);
  expect(value('Оплачено бригадам')).toHaveTextContent(/^40 000,00 ₽$/);
  expect(screen.getAllByText(/60 000,00 ₽. Нужна сверка/)).toHaveLength(2);
});

test('payment summaries explicitly label the fallback when only document totals exist', () => {
  render(<AccountingSummaryPanel C={{}} projects={[]} invoices={[]} card={{}}
    projectPaymentInAmount={projectPaymentIncomingAmount}
    supplierInvoices={[{paidAmount:60000}]} brigadeContracts={[{paidAmount:40000}]}/>);
  expect(value('Оплачено поставщикам')).toHaveTextContent(/^60 000,00 ₽$/);
  expect(screen.getByText('По счетам поставщиков')).toBeInTheDocument();
  expect(value('Оплачено бригадам')).toHaveTextContent(/^40 000,00 ₽$/);
  expect(screen.getByText('По договорам бригад')).toBeInTheDocument();
});
