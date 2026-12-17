import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import CashDesk from './CashDesk';
import {accountableBalance} from '../../utils/formatMoney';
import {checkedPayments,documentPacket} from './oneCFiles';

jest.mock('../../utils/commandUuid',()=>({commandUuid:()=> 'key'}));
const saved=global.fetch;
afterEach(()=>{global.fetch=saved;});
const book={companyId:2,shiftId:4,activeShiftId:4,balance:10,revision:7,events:[],
  shifts:[{id:4,openedAt:'2026-12-17T11:00:00Z'}],unsettled:[{id:3,due:4.25,recipient:'Мастер',project:'Лицей'}]};
const journal={ok:true,json:async()=>book};

test('director can inspect the journal but never sees actions',async()=>{
  global.fetch=jest.fn().mockResolvedValue(journal);
  render(<CashDesk API="" role="директор" companyId={2}/>);
  await screen.findByText(/Режим контроля/);
  expect(screen.queryByText('Внести деньги')).toBeNull();
  expect(global.fetch.mock.calls[0][0]).toBe('/accountable-payments/cash?companyId=2');
});

test('cash return submits once for the checked payment including expected shift and revision',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(journal).mockResolvedValueOnce({ok:true,json:async()=>({id:8})}).mockResolvedValue(journal);
  render(<CashDesk API="" role="бухгалтер" companyId={2}/>);
  fireEvent.change(await screen.findByLabelText(/Операция/),{target:{value:'return'}});
  fireEvent.change(screen.getByLabelText(/Выдача под отчёт/),{target:{value:'3'}});
  fireEvent.change(screen.getByPlaceholderText('0,00'),{target:{value:'4,25'}});
  const action=screen.getByText('Принять возврат');
  fireEvent.click(action);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(action);
  fireEvent.click(action);
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(3));
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toMatchObject({
    paymentId:3,received:true,amount:'4.25',companyId:2,revision:7,shiftId:4,kind:'return',commandId:'key'
  });
  expect(accountableBalance({amount:10.20,spentAmount:6.05,returnedAmount:4.15})).toBe(0);
});

test('1C export and import match exact company, statement and signed revision',()=>{
  const row={id:3,companyId:2,projectId:8,side:'customer',signStatus:'Подписан',docType:'Акт КС-3',
    partySnapshotHash:'a'.repeat(64),docDate:'2026-12-17',amount:300,partySnapshot:{includedKs2:[{documentId:1}]}};
  const packet=documentPacket([row,{...row,id:1,docType:'Акт КС-2'},{...row,companyId:1},
    {...row,side:'contractor'},{...row,signStatus:'Черновик'},{...row,projectId:9}],2,8);
  expect(packet.documents).toHaveLength(2);
  expect(packet.documents[0]).toMatchObject({amount:'300.00',ks2Ids:[1]});
  const pay={externalId:'in-1',date:'2026-12-17',amount:'120.10',documentId:3,snapshotHash:row.partySnapshotHash};
  const input={schema:'stroyka.payments.v1',currency:'RUB',companyId:2,projectId:8,payments:[pay]};
  expect(checkedPayments(input,packet)[0].doc.documentId).toBe(3);
  for (const wrong of [{companyId:1},{projectId:9},{currency:'EUR'},{payments:[pay,pay]}]) {
    expect(()=>checkedPayments({...input,...wrong},packet)).toThrow();
  }
  for (const change of [{documentId:1},{amount:'1.001'},{date:'2026-02-31'},{amount:'0.00'},{snapshotHash:'old'}]) {
    expect(()=>checkedPayments({...input,payments:[{...pay,...change}]},packet)).toThrow();
  }
});
