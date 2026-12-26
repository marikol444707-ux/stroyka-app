import { fireEvent, render, screen } from '@testing-library/react';
import AccountingSummaryPanel from './AccountingSummaryPanel';
import { projectPaymentIncomingAmount } from '../utils/projectPaymentUtils';

const invoice = { id: 41, companyId: 2, project: 'Цех', photoUrl: 'receipt.png', accountingStatus: 'К оплате' };
const payment = { id: 8, companyId: 2, amount: -3000, note: 'Аванс' };
const supplier = { ...payment, id: 7, amount: 3000, sourceKind: 'supplier_payment_ledger',
  operationId: 37, operationKind: 'payment', paymentBasis: { kind: 'warehouse', id: 41 } };
function show(rows, extra = {}) {
  const setAccountingTab = jest.fn();
  render(<AccountingSummaryPanel C={{}} isLeadership projects={[]} selectedCompanyId={2}
    invoices={[invoice]} projectPayments={rows} setAccountingTab={setAccountingTab}
    projectPaymentInAmount={projectPaymentIncomingAmount} {...extra}/>);
  return setAccountingTab;
}
const warning = () => screen.queryByRole('button', { name: /Оплаты без первички/ });

test('FIN-11: one checked receipt covers only its linked payment, even for identical amounts', () => {
  const open = show([supplier, {...payment, id: 9}, {...payment, id: 10, amount: -0.35}]);
  expect(warning()).toHaveTextContent(/Оплаты без первички\s*2\s*3 000,35 ₽/);
  fireEvent.click(warning());
  expect(open).toHaveBeenCalledWith('payments');
});

test.each([{companyId:3}, {id:42}, {photoUrl:''}, {accountingStatus:'На проверке'},
  {status:'Аннулирована'}, {accountingStatus:'Отклонена'}])('unconfirmed receipt %j', change => {
  show([supplier], {invoices:[{...invoice,...change}]});
  expect(warning()).toHaveTextContent('3 000,00 ₽');
});

test('a supplier bill or signed contract can support an advance without a receipt', () => {
  show([{...supplier, paymentBasis:{kind:'invoice',id:4}},
    {...payment,id:9,paymentBasis:{kind:'brigade_contract',id:3}}], {
    invoices:[], supplierInvoices:[{companyId:2,id:4,status:'Утверждён'}],
    brigadeContracts:[{companyId:2,id:3,status:'Подписан'}],
  });
  expect(warning()).toBeNull();
});

test('neither a draft, another company nor the same id in a different registry clears the gap', () => {
  show([{...supplier, paymentBasis:{kind:'invoice',id:41}},
    {...payment,id:9,paymentBasis:{kind:'brigade_contract',id:3}}], {
    supplierInvoices:[{companyId:3,id:41,status:'Оплачен'}],
    brigadeContracts:[{companyId:2,id:3,status:'Черновик'}],
  });
  expect(warning()).toHaveTextContent('6 000,00 ₽');
});

test('only posted outflows need documents, unrelated refunds do not reduce the gap', () => {
  show([payment,{...supplier,operationKind:'refund',amount:-4000},
    {...payment,id:9,amount:1000}, {...payment,id:10,amount:-100,customerActDocumentId:5}], {invoices:[]});
  expect(warning()).toHaveTextContent('3 000,00 ₽');
});

test('exact reversals cancel the original only, not a payment of the same value', () => {
  show([supplier,{...supplier,id:10,operationId:38,operationKind:'reversal',reversesId:37,amount:-3000},
    {...payment,id:11,note:'Оплата бригаде',amount:3000},
    {...payment,id:12,reversedBrigadePaymentId:11},payment], {invoices:[]});
  expect(warning()).toHaveTextContent(/Оплаты без первички\s*1\s*3 000,00 ₽/);
});

test('a reimbursed receipt needs its own attachment, a missing photo is not evidence', () => {
  show([{...payment,ownExpenseId:1},{...payment,id:9,ownExpenseId:2},
    {...payment,id:10,npdReceipt:{number:'12',date:'2026-10-01'}}],
  {ownExpenses:[{companyId:2,id:1,status:'Возмещено',photoUrl:'ticket.png'},
    {companyId:2,id:2,status:'Возмещено'}]});
  expect(warning()).toHaveTextContent(/Оплаты без первички\s*1\s*3 000,00 ₽/);
});
