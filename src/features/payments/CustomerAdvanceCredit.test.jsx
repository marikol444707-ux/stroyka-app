import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CustomerAdvanceCredit from './CustomerAdvanceCredit';

const opts={project:{id:6,companyId:9,name:'Лицей'},user:{role:'директор'},
  payments:[{id:4,projectId:6,companyId:9,amount:50,note:'Аванс по договору'},
    {id:3,projectId:6,companyId:11,amount:700,note:'Чужой'},
    {id:12,companyId:9,amount:999,note:'Оплата бригаде'}],
  acts:[{id:99,number:'300',amount:300,partySnapshotHash:'abc',
    partySnapshot:{contractBasis:{documentId:1,partySnapshotHash:'def',number:'22',date:'2026-12-01',version:1}}}],
  reload:jest.fn()};
const original=global.fetch;
const priorCrypto=Object.getOwnPropertyDescriptor(window,'crypto');
beforeAll(()=>{
  if (!window.crypto?.getRandomValues) Object.defineProperty(window,'crypto',{
    configurable:true,value:{getRandomValues:arr=>arr.fill(51)}});
});
afterAll(()=>{
  if (priorCrypto) Object.defineProperty(window,'crypto',priorCrypto);
  else delete window.crypto;
});
afterEach(()=>{global.fetch=original;jest.clearAllMocks();});

test('calculate only, confirm the precise signed terms, reuse the request after a lost reply',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({
    amount:'50.00',limit:'75.00',rateBps:2500,before:'300.00',after:'250.00',paymentId:4,
    received:'50.00',unallocated:'0.00',preview:'server-version'})})
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce({ok:true,json:async()=>({id:17,duplicate:true})});
  render(<CustomerAdvanceCredit {...opts}/>);
  fireEvent.click(screen.getByText('Зачесть аванс'));
  expect(screen.queryByText(/Чужой|Оплата бригаде/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Поступление от заказчика/),{target:{value:'4'}});
  fireEvent.change(screen.getByLabelText(/Справка КС-3/),{target:{value:'99'}});
  fireEvent.change(screen.getByPlaceholderText('Введите процент'),{target:{value:'25,001'}});
  expect(screen.getByText('Рассчитать зачёт')).toBeDisabled();
  fireEvent.change(screen.getByPlaceholderText('Введите процент'),{target:{value:'25'}});
  fireEvent.click(screen.getByText('Рассчитать зачёт'));
  const confirm=await screen.findByText('Подтвердить зачёт');
  expect(confirm).toBeDisabled();
  const [url,options]=fetch.mock.calls[0];
  expect(url).toMatch(/project-payments\/advance-credit$/);
  const body=JSON.parse(options.body);
  expect(body).toMatchObject({companyId:9,projectId:6,paymentId:4,contractId:1,documentId:99,rateBps:2500});
  expect(body.amount).toBeUndefined();
  expect(body.confirmed).toBeUndefined();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(confirm);
  await screen.findByRole('alert');
  fireEvent.click(confirm);
  await waitFor(()=>expect(opts.reload).toHaveBeenCalledTimes(1));
  expect(fetch.mock.calls[1][1].body).toEqual(fetch.mock.calls[2][1].body);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({confirmed:true,preview:'server-version'});
});

test('deputy, archive and accountant without reviewed receipts do not get a new allocation form',()=>{
  const {rerender}=render(<CustomerAdvanceCredit {...opts} user={{role:'зам_директора'}}/>);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<CustomerAdvanceCredit {...opts} project={{...opts.project,archived:true}}/>);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<CustomerAdvanceCredit {...opts} user={{role:'бухгалтер'}}/>);
  expect(screen.queryByRole('button')).toBeNull();
});

test('a cancelled advance is not offered, an equal new receipt is available',()=>{
  const old={...opts.payments[0],customerReceiptReversalId:7};
  const rows=[old,{id:7,companyId:9,amount:-50,reversedCustomerReceiptId:4}];
  const {rerender}=render(<CustomerAdvanceCredit {...opts} payments={rows}/>);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<CustomerAdvanceCredit {...opts} payments={[...rows,{...opts.payments[0],id:8}]}/>);
  fireEvent.click(screen.getByText('Зачесть аванс'));
  const options=screen.getByLabelText(/Поступление от заказчика/).options;
  expect(Array.from(options,row=>row.value)).toEqual(['','8']);
});
