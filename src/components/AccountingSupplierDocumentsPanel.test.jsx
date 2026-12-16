import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingSupplierDocumentsPanel from './AccountingSupplierDocumentsPanel';

const base={supplierId:7,supplierName:'Снабжение',companyId:2};
const invoice={...base,id:15,invoiceNumber:'СЧ-15',amount:1000,totalAmount:1000,paidAmount:500,warehouseInvoiceId:11};
const receipts=[600,400].map((total,i)=>({...base,id:10+i,number:'УПД-'+i,total,
  status:'Принята',project:'Школа',settlementInvoiceId:15}));
const panel=(bills,docs=receipts)=><AccountingSupplierDocumentsPanel C={{}} invoices={docs} supplierInvoices={bills}/>;
const group=()=>screen.getByRole('button',{name:/Снабжение/});

test('two partial deliveries share one settlement, including credit and its reversal',()=>{
  const {rerender}=render(panel([invoice]));
  expect(group()).toHaveTextContent('2 док. · к расчёту 1 000,00 ₽ · оплачено 500,00 ₽ · долг 500,00 ₽');
  expect(group()).not.toHaveTextContent(/расхождения|не связано/);
  rerender(panel([{...invoice,creditAmount:200,effectiveAmount:800,remainingAmount:300}]));
  expect(group()).toHaveTextContent('к расчёту 800,00 ₽ · оплачено 500,00 ₽ · долг 300,00 ₽');
  fireEvent.click(group());
  expect(screen.getAllByText(/Связано со счетом № СЧ-15/)).toHaveLength(2);
  expect(screen.getByText(/Школа · 600,00/)).toBeInTheDocument();
  expect(screen.getByText(/Школа · 400,00/)).toBeInTheDocument();
  rerender(panel([invoice]));
  expect(group()).toHaveTextContent('долг 500,00 ₽');
});

test('missing invoice cannot turn a linked shipment into new debt',()=>{
  const {rerender}=render(panel([]));
  expect(group()).not.toHaveTextContent(/долг/);
  rerender(panel([{...invoice,companyId:3,supplierId:78,supplierName:'Другой поставщик'}]));
  expect(group()).not.toHaveTextContent(/долг|оплачено/);
  fireEvent.click(group());
  expect(screen.queryByText(/Связано со счетом № СЧ-15/)).toBeNull();
  expect(screen.getAllByText(/Счёт недоступен для сверки/)).toHaveLength(2);
  expect(screen.queryByText(/Связать первичку/)).toBeNull();
});

test('excess on one invoice does not settle a different one and a cancelled bill has no debt',()=>{
  render(panel([{...invoice,effectiveAmount:375,overpaidAmount:125},
    {...base,id:16,amount:12.05}, {...base,id:17,amount:400,status:'Аннулирован'}]));
  expect(group()).toHaveTextContent('долг 12,05 ₽ · переплата 125,00 ₽');
});
