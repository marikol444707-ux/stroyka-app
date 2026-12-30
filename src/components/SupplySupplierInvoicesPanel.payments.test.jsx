import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import SupplySupplierInvoicesPanel from './SupplySupplierInvoicesPanel';
jest.mock('../features/supplier-payments/SupplierPaymentDialog',()=>props=><div role="dialog">Счёт {props.documentId}</div>);
const base={C:{},card:{},inp:{},btnO:{},btnG:{},btnGr:{},btnR:{},badge:()=>({}),
 user:{id:7,name:'Тестовый бухгалтер'},suppliers:[],projects:[],supplierInvoices:[{id:4,companyId:2,projectName:'Объект',supplierName:'Поставщик',invoiceNumber:'1',amount:100,paidAmount:0,status:'Утверждён'}],
 newSupplierInvoice:null,matchSearch:()=>true,expandedProject:'sup-Объект',canPay:true,
 companyContext:{mode:'company',selectedCompanyId:2},loadAll:jest.fn()};
const original=process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
afterEach(()=>{if(original===undefined)delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED=original;});
it('uses the transaction dialog rather than the two-request payment action',()=>{
 process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED='true';
 render(<SupplySupplierInvoicesPanel {...base}/>);
 expect(screen.queryByRole('button',{name:/^💰/})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Оплата и история'}));
 expect(screen.getByRole('dialog')).toHaveTextContent('Счёт 4');
});
it('opens payment history for an approved invoice without an object',()=>{
 process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED='true';
 render(<SupplySupplierInvoicesPanel {...base} expandedProject="sup-Без объекта"
  supplierInvoices={[{id:7,companyId:2,projectName:'',supplierName:'Склад',invoiceNumber:'7',
   amount:1000,paidAmount:0,status:'Утверждён'}]}/>);
 expect(screen.getByText('🏗 Без объекта')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Оплата и история'}));
 expect(screen.getByRole('dialog')).toHaveTextContent('Счёт 7');
});
it('keeps the manual invoice form for a bill without an object',()=>{
 render(<SupplySupplierInvoicesPanel {...base} newSupplierInvoice={{
  supplierId:'',supplierName:'',invoiceNumber:'',invoiceDate:'2026-12-30',amount:'',vatAmount:'',description:''
 }} setNewSupplierInvoice={jest.fn()}/>);
 expect(screen.getByText('Ручной счёт без привязки к объекту')).toBeInTheDocument();
});
it('keeps reversal/history accessible for a fully paid invoice',()=>{
 process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED='true';
 render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[{...base.supplierInvoices[0],status:'Оплачен',paidAmount:100}]}/>);
 expect(screen.getByRole('button',{name:'Оплата и история'})).toBeEnabled();
});
it('shows a supplier invoice that is waiting for approval',()=>{
 render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[{
  id:78, companyId:2, projectName:'Объект', supplierName:'Поставщик', invoiceNumber:'78',
  amount:1500, paidAmount:0, status:'На утверждении', offerId:78,
 }]}/>);
 expect(screen.getByText('Поставщик · № 78')).toBeInTheDocument();
 expect(screen.getByText(/Создан по выигранному КП #78/)).toBeInTheDocument();
});
it('shows the frozen contract bank briefly on the invoice card',()=>{
 render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[{
  ...base.supplierInvoices[0],offerId:71,paymentRequisites:{contractNumber:'Д-1',supplier:{bankName:'Тест Банк',rs:'40702810415590000143'}},
 }]}/>);
 expect(screen.getByText('🏦 Реквизиты из договора № Д-1 · Тест Банк · счёт •0143')).toBeInTheDocument();
});
it('legacy fallback records only a bank transfer the user confirms already happened',()=>{
 process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED='false';
 const confirm=jest.spyOn(window,'confirm').mockReturnValue(false);
 const prompt=jest.spyOn(window,'prompt').mockReturnValue('100');
 global.fetch=jest.fn();
 render(<SupplySupplierInvoicesPanel {...base}/>);
 expect(screen.queryByRole('button',{name:'Оплата и история'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'💰 Зафиксировать оплату'}));
 expect(confirm).toHaveBeenCalledWith('Деньги уже перечислены поставщику через банк? Программа только зафиксирует выполненную оплату.');
 expect(prompt).not.toHaveBeenCalled();
 expect(global.fetch).not.toHaveBeenCalled();
});

describe('Утверждение и долг по объекту',()=>{
 const invoice={...base.supplierInvoices[0],status:'На утверждении',amount:4000};
 const originalFetch=global.fetch;
 beforeEach(()=>{global.fetch=jest.fn();});
 afterEach(()=>{global.fetch=originalFetch;});
 const click=name=>fireEvent.click(screen.getByRole('button',{name}));
 it.each(['ООО «Тест»','«Тест»','ООО "Тест"'])('показывает дату и сохраняет кавычки в названии %s',supplierName=>{
  const bill={...invoice,supplierName,invoiceDate:'2026-02-01'};
  render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[bill]}/>);
  expect(screen.getByText(/01\.02\.2026/)).toBeVisible();
  click('Утвердить счёт');
  expect(screen.getByRole('group')).toHaveTextContent('Утвердить счёт № 1 от '+supplierName+' на 4 000,00 ₽?');
  expect(global.fetch).not.toHaveBeenCalled();
 });
 it('shows the exact invoice and allows cancellation and only one approval',async()=>{
  const reload=jest.fn();
  render(<SupplySupplierInvoicesPanel {...base} loadAll={reload} supplierInvoices={[invoice]}/>);
  click('Утвердить счёт');
  expect(screen.getByRole('group')).toHaveTextContent('Утвердить счёт № 1 от «Поставщик» на 4 000,00 ₽?');
  expect(screen.getByRole('group')).toHaveTextContent(/Для оплаты накладной нужно её фото.*Входящие документы.*Добавить фото/);
  expect(screen.getByRole('button',{name:'Подтвердить'})).toBeEnabled();
  click('Отмена');
  expect(screen.queryByText(/Для оплаты накладной нужно её фото/)).not.toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
  click('Утвердить счёт');
  global.fetch.mockResolvedValueOnce({ok:true});
  const button=screen.getByRole('button',{name:'Подтвердить'});
  fireEvent.click(button);
  fireEvent.click(button);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][0]).toMatch(/supplier-invoices\/4$/);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).status).toBe('Утверждён');
  await screen.findByText(/Счёт утверждён/);
  expect(reload).toHaveBeenCalledTimes(1);
 });
 it('resets confirmation when terms change and respects read-only access',()=>{
  const {rerender}=render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[invoice]}/>);
  click('Утвердить счёт');
  rerender(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[{...invoice,amount:4500}]}/>);
  expect(screen.queryByText('Подтвердить')).toBeNull();
  rerender(<SupplySupplierInvoicesPanel {...base} canPay={false} supplierInvoices={[invoice]}/>);
  expect(screen.queryByText('Утвердить счёт')).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
 });
 it('keeps a failed approval visible for correction',async()=>{
  global.fetch.mockResolvedValueOnce({ok:false,json:async()=>({detail:'Счёт изменён'})});
  render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[invoice]}/>);
  click('Утвердить счёт');
  click('Подтвердить');
  expect(await screen.findByRole('alert')).toHaveTextContent('Счёт изменён');
  click('Отмена');
  expect(global.fetch).toHaveBeenCalledTimes(1);
 });
 it('excludes pending invoices and does not offset credit on another invoice',()=>{
  const {rerender}=render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[invoice]}/>);
  expect(screen.queryByText(/⚠️ Долг/)).toBeNull();
  rerender(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[invoice,
   {...invoice,id:5,status:'Частично оплачен',paidAmount:1500.25},
   {...invoice,id:6,status:'Оплачен',paidAmount:4000,creditAmount:100,effectiveAmount:3900},
  ]}/>);
  expect(screen.getByText('⚠️ Долг 2 499,75 ₽')).toBeInTheDocument();
  expect(screen.getByText('2 499,75 ₽')).toBeInTheDocument();
 });
 it('uses the server remainder after a credit and hides debt on a cancelled invoice',()=>{
  render(<SupplySupplierInvoicesPanel {...base} supplierInvoices={[
   {...invoice,id:5,status:'Частично оплачен',amount:1000,paidAmount:500,creditAmount:200,
    effectiveAmount:800,remainingAmount:300},
   {...invoice,id:6,status:'Аннулирован',amount:400,paidAmount:0,remainingAmount:400},
  ]}/>);
  expect(screen.getByText('⚠️ Долг 300,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('Аннулирован')).toBeInTheDocument();
  expect(screen.queryByText(/Недоплата: 400/)).toBeNull();
 });
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

it('shows the supplier contract choice on a manual invoice when bindings are enabled', async () => {
  const flag = process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED;
  process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED = 'true';
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async url => ({
    ok: true,
    json: async () => String(url).includes('/supplier-invoices/contract-choices')
      ? {companyId: 2, supplierId: 5, items: [{
          id: 15, companyId: 2, supplierId: 5, version: 1, status: 'reviewed',
          number: 'Д-1', date: '2026-09-15', sourceFileId: 9,
          snapshot: {number: 'Д-1', date: '2026-09-15', paymentTerms: 'По счёту',
            buyer: {fullName: 'Покупатель', companyId: 2}, payer: {fullName: 'Покупатель', companyId: 2}},
        }]}
      : {ok: true, id: 14},
  }));
  try {
    render(<SupplySupplierInvoicesPanel {...base} suppliers={[{id: 5, name: 'Тест', companyId: 2}]}
      setNewSupplierInvoice={jest.fn()}
      newSupplierInvoice={{supplierId: 5, supplierName: 'Тест', invoiceNumber: '14', invoiceDate: '2026-12-23', amount: '100', vatAmount: '0', description: ''}}/>);
    expect(await screen.findByText('Договор выбран автоматически.')).toBeInTheDocument();
    expect(screen.getByText('Условия оплаты: По счёту')).toBeInTheDocument();
  } finally {
    global.fetch = originalFetch;
    if (flag === undefined) delete process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED = flag;
  }
});

it('records invoice and VAT amounts with decimal commas without losing kopecks',async()=>{
 const originalFetch=global.fetch;
 try {
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({ok:true,id:14})});
  const close=jest.fn();
  render(<SupplySupplierInvoicesPanel {...base} setNewSupplierInvoice={close}
    newSupplierInvoice={{supplierId:5,supplierName:'Тест',invoiceNumber:'14',date:'2026-12-23',amount:'1 250,25',vatAmount:'208,38',description:''}}/>);
  expect(screen.getByPlaceholderText(/Сумма с НДС/)).toHaveValue('1 250,25');
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Сохранить'}));});
  expect(close).toHaveBeenCalledWith(null);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({amount:1250.25,vatAmount:208.38});
 } finally {global.fetch=originalFetch;}
});
