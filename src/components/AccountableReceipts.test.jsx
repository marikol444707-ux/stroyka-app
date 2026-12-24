import React from 'react';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import AccountableReceipts from './AccountableReceipts';

jest.mock('./ExpenseReceiptPhoto',()=>()=>null);
const original = global.fetch;
const payment = {id:3, projectName:'Школа', companyId:4, amount:800.05, spentAmount:300.03, revision:2};
const reply = data => ({ok:true,json:async()=>data});
afterEach(()=>{global.fetch=original;});

test('personal screen loads only personal payments and marks the receipt for review', async()=>{
  global.fetch=jest.fn().mockResolvedValue(reply([payment]));
  const open=jest.fn();
  render(<AccountableReceipts API="" reviewer={false} C={{}} setReportingPayment={open}/>);
  fireEvent.click(await screen.findByText('Отчитаться'));
  expect(global.fetch.mock.calls).toEqual([['/accountable-payments/mine']]);
  expect(open).toHaveBeenCalledWith({...payment,personalReceipt:true});
  expect(screen.getByText(/Остаток 500,02/)).toBeInTheDocument();
});

test('pending receipt cannot be submitted twice',async()=>{
  global.fetch=jest.fn().mockResolvedValue(reply([{...payment,state:'pending',reportAmount:300}]));
  render(<AccountableReceipts API="" C={{}}/>);
  expect(await screen.findByText(/На проверке/)).toBeInTheDocument();
  expect(screen.queryByText('Отчитаться')).toBeNull();
});

test('finance can return with reason and the pending list refreshes',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(reply([{...payment,paymentId:2,photoUrl:'/tenant-files/5/content'}]))
    .mockResolvedValueOnce(reply({ok:true})).mockResolvedValue(reply([]));
  render(<AccountableReceipts API="" reviewer C={{}}/>);
  const button=await screen.findByText('Вернуть чек');
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Причина возврата'),{target:{value:'Не читается'}});
  fireEvent.click(button);
  await waitFor(()=>expect(screen.queryByText('Вернуть чек')).toBeNull());
  expect(global.fetch).toHaveBeenCalledWith('/accountable-payments/receipts/3/review',expect.objectContaining({
    body:JSON.stringify({state:'returned',reason:'Не читается'})
  }));
});
