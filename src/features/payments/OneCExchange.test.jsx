import React from 'react';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import OneCExchange from './OneCExchange';
import {checkedPayments,comparePayments,documentPacket,paymentFile,reconciliationFile,reconciliationSummary} from './oneCFiles';

const saved=global.fetch;
afterEach(()=>{global.fetch=saved;});
const document={id:4,companyId:2,projectId:9,docType:'Акт КС-3',side:'customer',number:'КС10',
  partySnapshotHash:'e'.repeat(64),docDate:'2026-12-16',amount:250,signStatus:'Подписан'};
const packet=documentPacket([document],2,9);
const row={externalId:'bank-17',date:'2026-12-17',amount:'125.01',documentId:4,snapshotHash:document.partySnapshotHash};
const input={schema:'stroyka.payments.v1',currency:'RUB',companyId:2,projectId:9,payments:[row]};
const props={API:'',companyId:2,role:'бухгалтер',projects:[{id:9,name:'Объект 9',companyId:2},
  {id:10,name:'Архив',archived:true,companyId:2},{id:12,name:'Скрытый',companyId:3}]};
const result={state:'ready',externalId:row.externalId,preview:'a'.repeat(64),remaining:'190.00',paid:'40.00',credited:'20.00',matches:[]};
const answer=(...rows)=>({companyId:2,projectId:9,rows});
const ok=data=>({ok:true,json:async()=>data});
async function start() {
  const view=render(<OneCExchange {...props}/>);
  expect(screen.queryByText(/Архив|Скрытый/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Объект/),{target:{value:'9'}});
  const picker=await screen.findByLabelText(/Проверить файл/);
  await act(async()=>{fireEvent.change(picker,{target:{files:[{size:500,text:async()=>JSON.stringify(input)}]}});});
  return view;
}

test('file totals, similar rows and exact versions are checked before confirming a receipt',()=>{
  const file={...input,payments:[row,{...row,externalId:'other'}]};
  const rows=checkedPayments(file,packet);
  const data=answer(result,{...result,externalId:'other'});
  const matched=comparePayments(rows,packet,data);
  expect(matched.every(r=>r.review && r.similar && r.exceeds)).toBe(true);
  expect(paymentFile(matched,packet)).toEqual(file);
  const report=reconciliationFile(matched,packet);
  expect(report.schema).toBe('stroyka.reconciliation.v1');
  expect(report.payments[0]).toMatchObject({paid:'40.00',credited:'20.00',remaining:'190.00',exceeds:true});
  expect(JSON.stringify(report)).not.toContain('preview');
  expect(()=>checkedPayments(report,packet)).toThrow();
  for(const change of [{companyId:1},{projectId:3},{rows:[result]},{rows:[...data.rows].reverse()}]) {
    expect(()=>comparePayments(rows,packet,{...data,...change})).toThrow();
  }
});

test('possible manual receipt requires explicit verification and the ledger refresh prevents replay',async()=>{
  const hit={...result,state:'review',matches:[11],matchCount:1};
  global.fetch=jest.fn().mockResolvedValueOnce(ok([document])).mockResolvedValueOnce(ok(answer(hit)))
    .mockResolvedValueOnce(ok({ok:true,id:22,companyId:2,customerActDocumentId:4}))
    .mockResolvedValueOnce(ok(answer({...result,state:'posted',paymentId:22})));
  await start();
  const button=await screen.findByText('Подтвердить оплату');
  expect(button).toBeDisabled();
  expect(screen.getByText(/Сверьте платежи №11/)).toBeVisible();
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(global.fetch.mock.calls[1][0]).toBe('/project-payments/one-c');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toMatchObject({action:'preview',file:input});
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);fireEvent.click(button);
  await screen.findByText('Уже зарегистрировано ранее №22');
  expect(global.fetch).toHaveBeenCalledTimes(4);
  expect(JSON.parse(global.fetch.mock.calls[2][1].body)).toMatchObject({
    action:'confirm',file:input,preview:hit.preview,confirmed:true,distinctPayment:true});
  expect(screen.queryByText('Подтвердить оплату')).toBeNull();
});

test('reconciliation report separates new rows from already posted duplicates',async()=>{
  const posted={...result,state:'posted',paymentId:22};
  global.fetch=jest.fn().mockResolvedValueOnce(ok([document])).mockResolvedValueOnce(ok(answer(result)))
    .mockResolvedValueOnce(ok({ok:true,id:22,companyId:2,customerActDocumentId:4}))
    .mockResolvedValueOnce(ok({...answer(posted),summary:{new:0,posted:1,skipped:1,errors:0,confirmed:1}}));
  await start();
  expect(await screen.findByText(/Сверка: новые 1 · уже учтены 0 · ошибки 0 · подтверждено 0/)).toBeVisible();
  fireEvent.click(screen.getByText('Подтвердить оплату'));
  await screen.findByText('Уже зарегистрировано ранее №22');
  expect(screen.getByText(/Сверка: новые 0 · уже учтены 1 · ошибки 0 · подтверждено 1/)).toBeVisible();
  expect(reconciliationSummary([{check:posted}])).toEqual({new:0,posted:1,skipped:1,errors:0,confirmed:1});
});

test('reloading the same file after confirmation does not add another receipt',async()=>{
  const posted={...result,state:'posted',paymentId:22};
  global.fetch=jest.fn()
    .mockResolvedValueOnce(ok([document])).mockResolvedValueOnce(ok(answer(result)))
    .mockResolvedValueOnce(ok({ok:true,id:22,companyId:2,customerActDocumentId:4}))
    .mockResolvedValueOnce(ok(answer(posted)))
    .mockResolvedValueOnce(ok(answer(posted)));
  await start();
  fireEvent.click(await screen.findByText('Подтвердить оплату'));
  await screen.findByText('Уже зарегистрировано ранее №22');
  const picker=screen.getByLabelText(/Проверить файл/);
  await act(async()=>{fireEvent.change(picker,{target:{files:[{size:500,text:async()=>JSON.stringify(input)}]}});});
  await screen.findByText('Уже зарегистрировано ранее №22');
  expect(screen.queryByText('Подтвердить оплату')).toBeNull();
  expect(screen.getByText(/подтверждено 1/)).toBeVisible();
  expect(global.fetch.mock.calls.filter(call=>JSON.parse(call[1]?.body||'{}').action==='confirm')).toHaveLength(1);
});

test('no retry without a fresh preview after an uncertain server response',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(ok([document])).mockResolvedValueOnce(ok(answer(result)))
    .mockRejectedValueOnce(new Error('Нет связи')).mockResolvedValueOnce(ok(answer({...result,state:'reversed',paymentId:55})));
  const view=await start();
  fireEvent.click(await screen.findByText('Подтвердить оплату'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Подтвердить оплату')).toBeNull();
  fireEvent.click(screen.getByText('Повторить сверку'));
  await screen.findByText(/№55 сторнирована/);
  expect(screen.queryByText('Подтвердить оплату')).toBeNull();
  view.rerender(<OneCExchange {...props} role="директор"/>);
  await waitFor(()=>expect(screen.queryByText(/№55 сторнирована/)).toBeNull());
  expect(screen.queryByLabelText(/Проверить файл/)).toBeNull();
});
