import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import MaterialReturn from './MaterialReturn';
import {createMaterialTransferActions} from './materialTransferActions';

const row = {name:'Вставка', project:'Объект', workPackage:'Стены', unit:'шт', quantity:4};
const sources = [17, 29].map(invoiceId=>({invoiceId, number:'П-1', date:'2026-12-15',
  supplier:'Компания ' + invoiceId, available:'2', returned:'0'}));
const card = {sources, companyId:2, projectId:42, returned:'0', available:3};
const prior = global.fetch;
afterEach(()=>{global.fetch=prior;});

test('checks total and each receipt, submits selected quantities only once', async ()=>{
  const refreshData = jest.fn();
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ok:true, json:async()=>card})
    .mockResolvedValueOnce({ok:true, json:async()=>({ok:true,historyIds:[44,45]})});
  const {returnMaterialToProject} = createMaterialTransferActions({
    API:'/api', notify:jest.fn(), refreshData, fmtMeasure:String});
  render(<MaterialReturn row={row} action={returnMaterialToProject}/>);
  fireEvent.click(screen.getByText('Вернуть остаток на склад'));
  const a = await screen.findByLabelText(/Компания 17/);
  const b = screen.getByLabelText(/Компания 29/);
  const change = (field,value) => fireEvent.change(field,{target:{value}});
  change(a,'2.1');
  expect(screen.getByText('Подтвердить возврат').disabled).toBe(true);
  change(a,'2');
  change(b,'2');
  expect(screen.getByText('Подтвердить возврат').disabled).toBe(true);
  change(a,'0,25');
  change(b,'0.75');
  fireEvent.click(screen.getByText('Подтвердить возврат 1 шт'));
  await waitFor(()=>expect(refreshData).toHaveBeenCalledTimes(1));
  const payloads = global.fetch.mock.calls.map(([,opts])=>JSON.parse(opts.body));
  expect(payloads[0]).toMatchObject({previewOnly:true,projectName:row.project});
  expect(payloads[1]).toMatchObject({companyId:2,projectId:42,quantity:1,confirmed:true,expectedPersonalReturned:'0',
    returnSources:[{invoiceId:17,quantity:'0.25',expectedReturned:'0'}, {invoiceId:29,quantity:'0.75',expectedReturned:'0'}]});
});

test('a failed preview or stale receipt never falls back to an unlinked return',async()=>{
  const action=jest.fn().mockRejectedValueOnce(new Error('Нет связи')).mockResolvedValueOnce(card)
    .mockRejectedValueOnce(new Error('Партия изменилась'));
  render(<MaterialReturn row={row} action={action}/>);
  fireEvent.click(screen.getByText('Вернуть остаток на склад'));
  await screen.findByText('Нет связи');
  fireEvent.click(screen.getByText('Вернуть остаток на склад'));
  fireEvent.change(await screen.findByLabelText(/Компания 29/),{target:{value:'1'}});
  fireEvent.click(screen.getByText('Подтвердить возврат 1 шт'));
  await screen.findByText('Партия изменилась');
  expect(action).toHaveBeenCalledTimes(3);
  expect(action.mock.calls[2][1].returnSources).toEqual([{invoiceId:29,quantity:'1',expectedReturned:'0'}]);
});
