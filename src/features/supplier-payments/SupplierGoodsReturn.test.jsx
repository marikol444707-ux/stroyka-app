import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SupplierGoodsReturn, {MainWarehouseReturn} from './SupplierGoodsReturn';
import {confirmedSettlement} from './returnConfirmation';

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

test('warehouse replacement receipt is confirmed without a financial amount',()=>{
  const note = {id:8, documentNumber:'В-1', documentDate:'2026-12-15', quantity:'2', adjusted:false};
  expect(confirmedSettlement({id:8, kind:'replace', status:'replaced', stockUnchanged:false}, note, 'replace_receive')).toBe(true);
  expect(confirmedSettlement({id:8, kind:'replace', status:'replaced', stockUnchanged:false, amount:'200.00'}, note, 'replace_receive')).toBe(true);
  expect(confirmedSettlement({id:8, kind:'replace', status:'awaiting_replacement', stockUnchanged:true}, note, 'replace_receive')).toBe(false);
});

test('closed replacement keeps the decision document beside the confirmation document',async()=>{
  await open({...pending, canAdjust:true, items:[{...row, amount:'200.00', goodsMovement:'handed',
    stockReduced:true, settlementStatus:'replaced', settled:true, settlementDocument:'ДОК-А',
    settlementDocumentDate:'2026-04-10', confirmationDocument:'ДОК-Б',
    confirmationDocumentDate:'2026-04-12'}]});
  expect(screen.getByText('Документ решения: № ДОК-А от 10.04.2026')).toBeInTheDocument();
  expect(screen.getByText('Документ подтверждения: № ДОК-Б от 12.04.2026')).toBeInTheDocument();
});

test('return card shows goods movement separately from settlement',async()=>{
  await open({...pending, items:[{...row, goodsMovement:'handed', stockReduced:true,
    settlementStatus:'pending', settled:false}]});
  expect(screen.getByText('Движение товара: передано поставщику, остаток уменьшен')).toBeInTheDocument();
  expect(screen.getByText('Денежный расчёт / замена: ожидает подтверждения')).toBeInTheDocument();
});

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
  fetch.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(asJson(creditResult))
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

function enterDocument(credit=false) {
  fireEvent.click(screen.getByText(credit?'Внести корректировку':'Оформить передачу поставщику'));
  if (!credit) fill(/Количество/,'2');
  fill(credit?'Номер корректировки':'Номер акта возврата',credit?'К-1':'В-1');
  fill(credit?'Дата корректировки':'Дата передачи','2026-12-16');
  fireEvent.click(screen.getByRole('checkbox'));
  return screen.getByText(credit?'Подтвердить корректировку':'Подтвердить передачу');
}

test.each([{}, {id:8,nonCash:true,amount:'200.00'}, {id:0}, {id:8,ok:false}, {id:8,detail:'Отказ'}, {id:8,error:'Ошибка'}])(
  'unconfirmed handover preserves the document and request key %j', async reply=>{
    const refresh=await open(opened);
    const send=enterDocument();
    fetch.mockResolvedValueOnce(asJson(reply)).mockResolvedValueOnce(asJson({id:8})).mockResolvedValueOnce(asJson(pending));
    fireEvent.click(send);
    await screen.findByRole('alert');
    expect(screen.queryByText(/Материал списан/)).toBeNull();
    expect(screen.getByLabelText('Номер акта возврата')).toHaveValue('В-1');
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(send);
    await screen.findByText(/Ожидает корректировки/);
    expect(fetch.mock.calls[2][1].body).toBe(fetch.mock.calls[1][1].body);
  });

const creditResult={operationId:71,kind:'credit',amount:'200.00',nonCash:true,projectPaymentId:null};
test.each([{kind:'payment'},{amount:'199.99'},{operationId:0},{projectPaymentId:3},{nonCash:false},{ok:false}])(
  'accounting rejects an unrelated or cash operation %j',async override=>{
    const card={...pending,canReturn:false,canAdjust:true,items:[{...row,amount:'200.00'}]};
    const refresh=await open(card);
    fetch.mockResolvedValueOnce(asJson({...creditResult,...override})).mockResolvedValueOnce(asJson(card));
    fireEvent.click(enterDocument(true));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Номер корректировки')).toHaveValue('К-1');
    expect(screen.queryByText(/Корректировка учтена/)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

test('main warehouse credit must confirm the selected return, then survive a failed reload',async()=>{
  const card={...pending,invoiceLineIndex:0,lotId:4,canAdjust:true,items:[{...row,amount:'200.00'}]};
  global.fetch=jest.fn().mockResolvedValueOnce(asJson(card)).mockResolvedValueOnce(asJson({id:9,nonCash:true,amount:'200.00'}))
    .mockResolvedValueOnce(asJson({id:8,nonCash:true,amount:'200.00'})).mockRejectedValueOnce(new TypeError('offline'));
  render(<SupplierGoodsReturn API="" companyId={2} receiptId={5} lineIndex={0}/>);
  fireEvent.click(screen.getByText('Возврат поставщику'));
  await screen.findByText(/Доступно к возврату/);
  const send=enterDocument(true);
  fireEvent.click(send);
  await screen.findByRole('alert');
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(send);
  expect(await screen.findByRole('status')).toHaveTextContent('Корректировка учтена');
  expect(screen.queryByText('Подтвердить корректировку')).toBeNull();
  expect(fetch.mock.calls[2][1].body).toBe(fetch.mock.calls[1][1].body);
});

test('a different company cannot inherit an open act for an identically numbered delivery',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(asJson(opened));
  const view=render(<SupplierGoodsReturn API="" companyId={2} deliveryId={7}/>);
  fireEvent.click(screen.getByText('Возврат поставщику'));
  await screen.findByText(/Доступно к возврату/);
  enterDocument();
  view.rerender(<SupplierGoodsReturn API="" companyId={3} deliveryId={7}/>);
  expect(screen.queryByText('Подтвердить передачу')).toBeNull();
  expect(screen.queryByText(/Т-1/)).toBeNull();
});

test('пустой ответ сохраняет номер акта и показывает понятное предупреждение',async()=>{
  await open(opened);
  fetch.mockResolvedValueOnce({ok:true,json:async()=>{throw new SyntaxError('Unexpected end of JSON input');}});
  fireEvent.click(enterDocument());
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось прочитать ответ сервера');
  expect(screen.getByLabelText('Номер акта возврата')).toHaveValue('В-1');
});

test('без суммы корректировки нельзя подтвердить уменьшение долга',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(asJson({...pending,canAdjust:true}));
  render(<SupplierGoodsReturn API="" companyId={2} deliveryId={7}/>);
  fireEvent.click(screen.getByText('Возврат поставщику'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Внести корректировку')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось сверить');
});
