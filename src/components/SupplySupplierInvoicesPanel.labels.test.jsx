import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import SupplySupplierInvoicesPanel from './SupplySupplierInvoicesPanel';
import AccountingIncomingDocumentsPanel from './AccountingIncomingDocumentsPanel';
import {askText, confirmAction} from '../utils/actionDialogs';

jest.mock('../utils/actionDialogs', () => ({confirmAction:jest.fn(), askText:jest.fn()}));
jest.mock('./warehouse/ReceiptOrderAction', () => () => null);
jest.mock('./AccountingDocumentAttachment', () => () => null);
jest.mock('../api', () => ({API:'/local-test'}));
jest.mock('../features/supply/DirectDeliveryPlan', () => () => null);
jest.mock('../features/supply/InvoiceDeliveryProgress', () => () => null);
jest.mock('../features/supplier-payments/SupplierPaymentButton', () => () => null);

const enabled = process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
const originalFetch = global.fetch;
beforeEach(() => {
  process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = 'false';
  global.fetch = jest.fn();
});
afterEach(() => {
  if (enabled === undefined) delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = enabled;
  global.fetch = originalFetch;
  jest.resetAllMocks();
});

function view(count = 1, canPay = true) {
  const invoices = Array.from({length:count}, (_,i) => ({
    id:i+1, invoiceNumber:String(i+1), status:'Утверждён', amount:100, supplierName:'Поставщик',
  }));
  return render(<SupplySupplierInvoicesPanel C={{}} badge={() => ({})} user={{id:1,name:'Тест'}}
    supplierInvoices={invoices} suppliers={[]} projects={[]} canPay={canPay}
    listSearch="" setListSearch={jest.fn()} matchSearch={() => true} loadAll={jest.fn()}
    expandedProject={count === 1 ? 'sup-Без объекта' : null}/>);
}

test('поле поиска счетов содержит одну декоративную лупу и доступное название',()=>{
  view();
  const input=screen.getByRole('textbox',{name:'Поиск по счетам поставщиков'});
  expect(input).toHaveAttribute('placeholder','Поиск по поставщику, № счёта, объекту');
  expect(input.parentElement.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
});

test.each([[1,'счёт'],[2,'счета'],[4,'счета'],[5,'счетов'],[11,'счетов'],[21,'счёт'],[22,'счета']])(
  'склонение количества счетов: %i %s', (count, noun) => {
    view(count);
    expect(screen.getByText(new RegExp('^'+count+' '+noun+' · итого '))).toBeInTheDocument();
  }
);

test('не показывает сохранение до ввода суммы, блокирует повтор, позволяет отменить', async () => {
  let confirm, answer;
  confirmAction.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  askText.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  view();
  const button = screen.getByRole('button',{name:/Зафиксировать оплату/});
  fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(button).toHaveTextContent('Ждём подтверждения…');
  fireEvent.click(button);
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect(askText).not.toHaveBeenCalled();
  await act(async () => { confirm(true); });
  expect(button).toHaveTextContent('Укажите сумму…');
  expect(global.fetch).not.toHaveBeenCalled();
  await act(async () => { answer(null); });
  expect(button).toBeEnabled();
  expect(button).toHaveTextContent('Зафиксировать оплату');
  confirmAction.mockResolvedValueOnce(false);
  await act(async () => { fireEvent.click(button); });
  expect(askText).toHaveBeenCalledTimes(1);
  expect(global.fetch).not.toHaveBeenCalled();
});

test('показывает сохранение только при записи подтверждённой суммы', async () => {
  let finish;
  confirmAction.mockResolvedValueOnce(true);
  askText.mockResolvedValueOnce('30');
  global.fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  view();
  const button = screen.getByRole('button',{name:/Зафиксировать оплату/});
  await act(async () => { fireEvent.click(button); });
  expect(button).toHaveTextContent('Сохраняем…');
  expect(button).toBeDisabled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({paidAmount:30,status:'Частично оплачен'});
  await act(async () => { finish({ok:true,json:async () => ({})}); });
  expect(button).toBeEnabled();
});

test('без права оплаты кнопка не появляется', () => {
  view(1,false);
  expect(screen.queryByRole('button',{name:/Зафиксировать оплату/})).toBeNull();
});

test('при отмене подтверждения в бухгалтерии нет записи и запроса суммы', async () => {
  let confirm;
  confirmAction.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  render(<AccountingIncomingDocumentsPanel C={{}} card={{}} user={{id:7}}
    companyContext={{mode:'company',selectedCompanyId:2}}
    invoices={[{id:42,companyId:2,supplierId:3,supplierName:'Тест',project:'Объект',
      accountingStatus:'К оплате',photos:['/test.jpg'],totalWithVat:100,paidAmount:0,
      items:[{name:'Материал',quantity:1,unit:'шт',price:100}]}]}
    supplierInvoices={[]} suppliers={[]} warehouseInvoiceEstimateControl={() => []}
    fileSrc={value => value} uploadPhoto={jest.fn()} refreshData={jest.fn()}/>);
  const button = screen.getByRole('button',{name:/Зафиксировать оплату/});
  fireEvent.click(button);
  expect(button).toHaveTextContent('Ждём подтверждения…');
  expect(button).toBeDisabled();
  await act(async () => { confirm(false); });
  expect(button).toBeEnabled();
  expect(askText).not.toHaveBeenCalled();
  expect(global.fetch).not.toHaveBeenCalled();
});
