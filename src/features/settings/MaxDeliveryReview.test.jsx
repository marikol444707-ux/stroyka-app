import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import MaxDeliveryReview from './MaxDeliveryReview';

jest.mock('../../utils/actionDialogs',()=>({
  confirmAction: (...args) => globalThis.confirm(...args),
}));

const props={API:'',companyId:2,readOnly:false,C:{text:'#111',textSec:'#666',border:'#ccc',danger:'#900'},
  card:{},btnO:{},btnG:{}};
const item={id:17,title:'Запрос КП',eventType:'supplier_kp_requested',entityId:44,recipient:'Поставщик',
  version:'2026-12-17T10:00:00',ready:true,canRetry:true,attempts:1,status:'sending'};
const sending={...item,needsStatusCheck:true,history:[]};
const queued={...sending,status:'queued',canRetry:false,needsStatusCheck:false,
  history:[{action:'max_review_retry',description:'Повтор MAX после проверки'}]};

beforeEach(()=>{
  global.confirm=jest.fn(()=>true);
});

test('manual retry checks current status first and keeps one task with attempt history',async()=>{
  global.fetch=jest.fn()
    .mockResolvedValueOnce({ok:true,json:async()=>({items:[item]})})
    .mockResolvedValueOnce({ok:true,json:async()=>sending})
    .mockResolvedValueOnce({ok:true,json:async()=>({id:17,status:'queued',attempts:1,entityId:44,history:queued.history,duplicateTask:false})})
    .mockResolvedValueOnce({ok:true,json:async()=>queued});
  render(<MaxDeliveryReview {...props}/>);
  fireEvent.click(screen.getByText('Проверить отправки'));
  fireEvent.click(await screen.findByText('Отправить повторно'));
  await screen.findByText(/Задача остаётся одна/);
  expect(global.fetch.mock.calls[1][0]).toBe('/messenger-outbox/max-review/17');
  expect(global.fetch.mock.calls[1][1].method).toBeUndefined();
  expect(JSON.parse(global.fetch.mock.calls[2][1].body)).toMatchObject({decision:'retry',confirmed:true});
  expect(screen.getByText('История попыток доставки')).toBeVisible();
  expect(screen.getByText('Повтор MAX после проверки')).toBeVisible();
  expect(screen.getByText(/задача\/запись №44/)).toBeVisible();
});

test('already delivered status blocks retry and does not create a second task',async()=>{
  global.fetch=jest.fn()
    .mockResolvedValueOnce({ok:true,json:async()=>({items:[item]})})
    .mockResolvedValueOnce({ok:true,json:async()=>({...queued,status:'sent',history:[{description:'Доставка MAX подтверждена вручную'}]})});
  render(<MaxDeliveryReview {...props}/>);
  fireEvent.click(screen.getByText('Проверить отправки'));
  fireEvent.click(await screen.findByText('Отправить повторно'));
  await screen.findByText(/Доставка уже подтверждена/);
  expect(global.fetch.mock.calls.filter(call=>call[1]?.method==='POST')).toHaveLength(0);
  expect(screen.getByText('Доставка MAX подтверждена вручную')).toBeVisible();
});
