import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {confirmWorkReceipts, WorkReceiptChoice} from './WorkReceiptChoice';

const sources = [14, 15].map(invoiceId=>({invoiceId,number:'Н-1',supplier:'Поставщик '+invoiceId,available:'2',returned:'0.5'}));
const row = {name:'Муфта',unit:'шт',quantity:3,personalQuantity:3,warehouseQuantity:0};
const transfer = {invoiceId:14,materialName:row.name,projectName:'Объект',toUserId:7,signed:true};
const args = {titles:['Монтаж'],project:{id:5,name:'Объект'},transfers:[transfer],user:{id:7},
  headers:{'X-Company-Id':'2'},API:'/api',fallback:jest.fn(()=>true)};
const prev = global.fetch;
afterEach(()=>{global.fetch=prev; jest.clearAllMocks();});

test('records the exact work split only on confirmation and refuses an oversized receipt',async()=>{
  const item={...row};
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({sources,companyId:2,projectId:5})});
  let pending;
  await act(async()=>{pending=confirmWorkReceipts({...args,groups:[[item]]});});
  const [a,b]=screen.getAllByRole('textbox');
  const submit=screen.getByText('Отправить и списать');
  fireEvent.change(a,{target:{value:'2.01'}});
  fireEvent.change(b,{target:{value:'0,99'}});
  expect(submit.disabled).toBe(true);
  expect(item.personalReceipts).toBeUndefined();
  fireEvent.change(a,{target:{value:'1,75'}});
  fireEvent.change(b,{target:{value:'1,25'}});
  fireEvent.click(submit);
  expect(await pending).toBe(true);
  expect(item.receiptsConfirmed).toBe(true);
  expect(item.personalReceipts).toEqual([{invoiceId:14,expectedReturned:'0.5',quantity:'1.75'},
    {invoiceId:15,expectedReturned:'0.5',quantity:'1.25'}]);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({projectId:5,previewOnly:true,materialName:'Муфта'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(args.fallback).not.toHaveBeenCalled();
});

test('one receipt cannot be consumed twice across work rows',()=>{
  const finish=jest.fn();
  const lines=[1,2].map(n=>({row:{...row,quantity:1.5,personalQuantity:1.5},title:'Работа '+n,sources:[sources[0]]}));
  render(<WorkReceiptChoice lines={lines} finish={finish}/>);
  expect(screen.getByText('Отправить и списать').disabled).toBe(true);
  fireEvent.click(screen.getByText('Отмена'));
  expect(finish).toHaveBeenCalledWith(null);
});

test('a different company from the preview cannot fall back to pooled use',async()=>{
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({sources,companyId:3,projectId:5})});
  await expect(confirmWorkReceipts({...args,groups:[[{...row}]]})).rejects.toThrow(/компанию/);
  expect(args.fallback).not.toHaveBeenCalled();
});
