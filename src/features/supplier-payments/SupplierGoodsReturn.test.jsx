import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SupplierGoodsReturn, {MainWarehouseReturn} from './SupplierGoodsReturn';

jest.mock('../../utils/commandUuid', () => ({commandUuid:()=> 'aaf39fd9-1f8e-4571-84fe-ac1e4ccdee12'}));
const original = global.fetch;
afterEach(()=>{global.fetch = original;});
const opened = {warehouseInvoiceId:5, number:'Т-1', unit:'шт', available:'6', returned:'0', items:[],
  canReturn:true, canAdjust:false};
const row = {id:8, documentNumber:'В-1', documentDate:'2026-12-15', quantity:'2', adjusted:false};
const pending = {...opened, available:'4', returned:'2', items:[row]};
const asJson = body => ({ok:true, json:async()=>body});
const fill = (label,value) => fireEvent.change(screen.getByLabelText(label), {target:{value}});
async function open(card) {
  const refresh = jest.fn();
  global.fetch = jest.fn().mockResolvedValueOnce(asJson(card));
  render(<SupplierGoodsReturn API="" companyId={2} deliveryId={7} refresh={refresh}/>);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Возврат поставщику'));
  await screen.findByText(/Доступно к возврату/);
  return refresh;
}

test('physical handover needs a fresh confirmation and never sends a financial amount',async()=>{
  const refresh = await open(opened);
  fireEvent.click(screen.getByText('Оформить передачу поставщику'));
  fill('Номер акта возврата','В-1');
  fill('Дата передачи','2026-12-15');
  fill(/Количество/,'7');
  const button = screen.getByText('Подтвердить передачу');
  fireEvent.click(screen.getByRole('checkbox'));
  expect(button).toBeDisabled();
  fill(/Количество/,'2');
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox'));
  fetch.mockResolvedValueOnce(asJson({id:8})).mockResolvedValueOnce(asJson(pending));
  fireEvent.click(button);
  await screen.findByText(/Ожидает корректировки/);
  expect(fetch.mock.calls[1][0]).toBe('/companies/2/supplier-returns/delivery/7');
  const options = fetch.mock.calls[1][1];
  expect(options.headers['X-Company-Id']).toBe('2');
  expect(JSON.parse(options.body)).toMatchObject({quantity:'2', documentNumber:'В-1',
    expectedReturned:'0', confirmed:true, warehouseInvoiceId:5});
  expect(JSON.parse(options.body).amount).toBeUndefined();
  expect(screen.queryByText('Внести корректировку')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('accountant confirms one return without specifying the invoice or inventing an amount',async()=>{
  const card = {...pending,canReturn:false,canAdjust:true,items:[{...row,amount:'200.00'}]};
  await open(card);
  expect(screen.queryByText('Оформить передачу поставщику')).toBeNull();
  fireEvent.click(screen.getByText('Внести корректировку'));
  fill('Номер корректировки','К-1');
  fill('Дата корректировки','2026-12-16');
  const button = screen.getByText('Подтвердить корректировку');
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fetch.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(asJson({nonCash:true}))
    .mockResolvedValueOnce(asJson({...card,items:[{...row,amount:'200.00',adjusted:true,adjustment:'К-1'}]}));
  fireEvent.click(button);
  await screen.findByRole('alert');
  fireEvent.click(button);
  await screen.findByText(/Корректировка учтена № К-1/);
  expect(fetch.mock.calls[1][0]).toBe('/companies/2/supplier-returns/8/credit');
  expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[2][1].body);
  expect(Object.keys(JSON.parse(fetch.mock.calls[1][1].body)).sort())
    .toEqual(['confirmed','documentDate','documentNumber','requestId']);
  expect(screen.queryByText('Внести корректировку')).toBeNull();
});

test('main warehouse selects the original line and sends the verified lot with the physical handover', async()=>{
  const card = {...opened,invoiceLineIndex:4,lotId:32,material:'Кабель'};
  global.fetch = jest.fn().mockResolvedValueOnce(asJson(card)).mockResolvedValueOnce(asJson({id:8}))
    .mockResolvedValueOnce(asJson({...card,available:'4',returned:'2',items:[row]}));
  const invoice = {id:5,companyId:2,mainReturnLines:[{index:0,name:'Кабель',unit:'шт',pending:1},
    {index:4,name:'Кабель',unit:'шт',pending:0}]};
  render(<MainWarehouseReturn invoice={invoice} API="/api"/>);
  expect(screen.queryByText('Возврат поставщику')).toBeNull();
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'4'}});
  fireEvent.click(screen.getByText('Возврат поставщику'));
  await screen.findByText(/Основной склад · Кабель · строка № 5/);
  fireEvent.click(screen.getByText('Оформить передачу поставщику'));
  fill('Номер акта возврата','В-1');
  fill('Дата передачи','2026-12-15');
  fill('Количество, шт','2');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Подтвердить передачу'));
  await screen.findByText(/Ожидает корректировки/);
  expect(fetch.mock.calls[1][0]).toBe('/api/companies/2/supplier-returns/main/5/4');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({lotId:32,warehouseInvoiceId:5,quantity:'2'});
});

test('a response for a different receipt line cannot be used',async()=>{
  global.fetch = jest.fn().mockResolvedValueOnce(asJson({...opened,invoiceLineIndex:0,lotId:32}));
  render(<SupplierGoodsReturn API="" companyId={2} receiptId={5} lineIndex={4}/>);
  fireEvent.click(screen.getByText('Возврат поставщику'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Оформить передачу поставщику')).toBeNull();
});
