import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingIncomingDocumentsPanel from './AccountingIncomingDocumentsPanel';

jest.mock('../features/supplier-payments/SupplierPaymentDialog', () => props => (
  <div role="dialog">{props.documentKind}:{props.documentId}<button onClick={props.onClose}>Закрыть</button></div>
));

test('both partial receipts open the same invoice payment and have no separate debt action', () => {
  const flag = process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = 'true';
  try {
    render(<AccountingIncomingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
      btnR={{}} btnGr={{}} inp={{}} companyContext={{mode:'company',selectedCompanyId:2}}
      user={{id:7}} warehouseInvoiceEstimateControl={() => []}
      invoices={[91,92].map(id => ({id,companyId:2,settlementInvoiceId:4,number:String(id),
        supplierId:3,supplierName:'Поставщик',project:'Объект',totalWithVat:100,items:[]}))}
      supplierInvoices={[{id:4,companyId:2,invoiceNumber:'СЧ-4',supplierId:3,amount:200,paidAmount:40}]}
    />);
    expect(screen.getAllByText('Стоимость поступления')).toHaveLength(2);
    expect(screen.getByText('Без отдельного долга')).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Оплатить'})).not.toBeInTheDocument();
    const buttons = screen.getAllByRole('button',{name:'Оплата и история'});
    fireEvent.click(buttons[0]);
    expect(screen.getByRole('dialog')).toHaveTextContent('invoice:4');
    fireEvent.click(screen.getByRole('button',{name:'Закрыть'}));
    fireEvent.click(buttons[1]);
    expect(screen.getByRole('dialog')).toHaveTextContent('invoice:4');
  } finally {
    if (flag === undefined) delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = flag;
  }
});

test('rejected receipt is labelled as not accepted instead of available material', () => {
  render(<AccountingIncomingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    btnR={{}} btnGr={{}} inp={{}} warehouseInvoiceEstimateControl={() => []}
    invoices={[{id:91,companyId:2,settlementInvoiceId:4,receiptAccepted:false,receiptQualityStatus:'Брак',
      supplierId:3,project:'Объект',totalWithVat:100,items:[]}]} />);
  expect(screen.getByText('Стоимость непринятого товара')).toBeInTheDocument();
  expect(screen.getByText(/Не принято на склад: Брак/)).toBeInTheDocument();
  expect(screen.getByText('Без отдельного долга')).toBeInTheDocument();
});

test('FIN-05 keeps the receipt value in the detail and excludes it from the settlement total', () => {
  render(<AccountingIncomingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    btnR={{}} btnGr={{}} inp={{}} warehouseInvoiceEstimateControl={() => []}
    invoices={[{id:91,companyId:2,settlementInvoiceId:4,supplierId:3,project:'Объект',totalWithVat:100000,items:[]}]} />);
  expect(screen.getByText('Стоимость поступления').parentElement).toHaveTextContent('100 000,00 ₽');
  expect(screen.getByRole('button',{name:/Поступления по счетам/})).toHaveTextContent('Без отдельного долга');
  expect(screen.getByRole('button',{name:/Все документы/})).toHaveTextContent('0,00 ₽');
});

test('FIN-05 incoming register flags a missing settlement link too', () => {
  render(<AccountingIncomingDocumentsPanel C={{}} card={{}} btnO={{}} btnG={{}} btnB={{}}
    btnR={{}} btnGr={{}} inp={{}} warehouseInvoiceEstimateControl={() => []}
    invoices={[{id:92,companyId:2,accountingStatus:'Расчёты по счёту',supplierId:3,project:'Объект',totalWithVat:100000,items:[]}]} />);
  expect(screen.getByRole('button',{name:/Поступления по счетам/})).toHaveTextContent('Проверьте связь со счётом');
  expect(screen.getByRole('button',{name:/Все документы/})).toHaveTextContent('100 000,00 ₽');
});
