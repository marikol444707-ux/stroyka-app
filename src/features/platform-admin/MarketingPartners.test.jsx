import {act,fireEvent,render,screen} from '@testing-library/react';
import MarketingPartners,{documentText} from './MarketingPartners';

const props={head:{id:'draft',version:3,content:{topic:'partner',advertiser:'ДемоБетон'}}};
const info={today:'2026-12-20',partners:{concrete:'ДемоБетон',supply:'ДемоСнаб'},items:[]};
const row={id:'order',revision:2,version:3,starts:info.today,ends:'2026-12-22',status:'blocked',
  snapshot:{price:1500000,title:'Бетон',number:'DEMO-1',placement:'Главная',buyer:{name:'ДемоБетон',bank:'Банк 1'},
    seller:{name:'Площадка',bank:'Банк 2'},starts:info.today,ends:'2026-12-22',issued:info.today},
  state:{history:[],payments:{},refunds:{}},paid:0,balance:0,refunded:0,blockers:['Нужна оплата'],current:true};
const ok=data=>({ok:true,json:async()=>data});
const crypto=Object.getOwnPropertyDescriptor(window,'crypto');
beforeEach(()=>{
  Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID:()=> 'key'}});
  jest.spyOn(window,'confirm').mockReturnValue(true);
});
afterEach(()=>{
  jest.restoreAllMocks();
  if(crypto)Object.defineProperty(window,'crypto',crypto);
  else delete window.crypto;
});

test('issue requires the matching advertiser, confirmation and one request per click burst',async()=>{
  let finish;
  const send=jest.fn(async(path,opts)=>opts?new Promise(resolve=>{finish=resolve;}):ok(info));
  render(<MarketingPartners {...props} sendJson={send}/>);
  const buyer=await screen.findByLabelText('Рекламодатель и плательщик');
  fireEvent.change(buyer,{target:{value:'supply'}});
  fireEvent.change(screen.getByLabelText('Стоимость, ₽'),{target:{value:'15000,01'}});
  const button=screen.getByText('Оформить договор и счёт');
  expect(button).toBeDisabled();
  fireEvent.change(buyer,{target:{value:'concrete'}});
  window.confirm.mockReturnValueOnce(false);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.parse(send.mock.calls[1][1].body)).toMatchObject({action:'issue',partner:'concrete',price:'15000,01',version:3});
  await act(async()=>finish(ok(row)));
});

test('blocked launch, cancelled refund and a rejected payment do not report success',async()=>{
  const send=jest.fn(async(path,opts)=>opts?{ok:false,json:async()=>({detail:'Номер уже учтён'})}:ok({...info,items:[{...row,balance:50}]}));
  render(<MarketingPartners {...props} sendJson={send}/>);
  expect(await screen.findByText('Запустить учебный показ')).toBeDisabled();
  fireEvent.click(screen.getByText('Поступления и возвраты'));
  fireEvent.change(screen.getByLabelText('Номер операции'),{target:{value:'N1'}});
  fireEvent.change(screen.getByLabelText('Сумма, ₽'),{target:{value:'0,50'}});
  window.confirm.mockReturnValueOnce(false);
  fireEvent.click(screen.getByText('Подтвердить возврат'));
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Учесть поступление'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Номер уже учтён');
  expect(screen.queryByRole('status')).toBeNull();
});

test('original documents stay stable after rescheduling and closing',()=>{
  const original=documentText(row,'Счёт');
  const amended={...row,starts:'2027-01-01',ends:'2027-01-03',state:{...row.state,
    history:[{date:info.today,starts:'2027-01-01',ends:'2027-01-03'}],closed:{date:'2027-01-04',provided:0}}};
  expect(documentText(amended,'Счёт')).toBe(original);
  expect(original).toContain('Банк 1');
  expect(documentText(amended,'Допсоглашения')).toContain('01.01.2027');
  expect(documentText(amended,'Акт')).toContain('04.01.2027');
});

test('statement preview rejects unrelated invoices and posts only after confirmation',async()=>{
  const send=jest.fn(async(path,opts)=>ok(opts?row:{...info,items:[{...row,snapshot:{...row.snapshot,partner:'concrete'}}]}));
  render(<MarketingPartners {...props} sendJson={send}/>);
  const input=await screen.findByLabelText('Строка выписки');
  const button=screen.getByText('Подтвердить строку выписки');
  fireEvent.change(input,{target:{value:'2026-12-20;A;DEMO-2;concrete;12,31'}});
  expect(button).toBeDisabled();
  fireEvent.change(input,{target:{value:'2026-12-20;A;DEMO-1;concrete;12,31'}});
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  await screen.findByRole('status');
  expect(JSON.parse(send.mock.calls[1][1].body)).toMatchObject({action:'statement',invoice:'DEMO-1',amount:'12,31'});
});

test('expired reservations allow settlement and cancellation but not a fresh registration or shift',async()=>{
  const expired={...row,status:'expired',balance:500,state:{...row.state,holdUntil:'2026-12-19T09:00:00Z'}};
  const send=jest.fn(async()=>ok({...info,items:[expired]}));
  render(<MarketingPartners {...props} sendJson={send}/>);
  await screen.findByText('Бронь истекла');
  expect(screen.getByText('Отменить заказ')).toBeEnabled();
  expect(screen.getByText('Поступления и возвраты')).toBeInTheDocument();
  expect(screen.queryByText('Перенести весь срок')).toBeNull();
  expect(screen.queryByText('Сымитировать регистрацию')).toBeNull();
  expect(screen.queryByText('Сверить строку учебной выписки')).toBeNull();
});

test('owner suspends just the chosen advertiser, including confirmation and revision',async()=>{
  const partner={id:11,name:'ДемоБетон',partner:'concrete',blocked:false,history:[],revision:2,enabled:1,reviews:0,pending:1};
  const send=jest.fn(async(path,opts)=>opts?ok({blocked:true,revision:3,stopped:1}):
    ok({...info,moderation:[{...partner,blocked:send.mock.calls.length>1}]}));
  render(<MarketingPartners {...props} sendJson={send}/>);
  fireEvent.click(await screen.findByText(/Управление рекламодателями/));
  const pause=screen.getByText('Приостановить размещения · ДемоБетон');
  expect(pause).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Причина решения по ДемоБетон'),{target:{value:'Проверка жалобы'}});
  window.confirm.mockReturnValueOnce(false);
  fireEvent.click(pause);
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(pause);
  fireEvent.click(pause);
  await screen.findByText(/Остановлено показов и плановых запусков · 1/);
  const writes=send.mock.calls.filter(([,opts])=>opts?.method==='PUT');
  expect(writes).toHaveLength(1);
  expect(writes[0][0]).toBe('/system/marketing/moderation/11');
  expect(JSON.parse(writes[0][1].body)).toEqual({partner:'concrete',reason:'Проверка жалобы',revision:2,blocked:true,confirmed:true});
  await screen.findByText('Снять блокировку · ДемоБетон');
});

test('stale moderation decision does not overwrite a concurrent decision',async()=>{
  const partner={id:12,name:'ДемоСнаб',partner:'supply',blocked:true,history:[],revision:1,enabled:0,reviews:1,pending:0};
  const send=jest.fn(async(path,opts)=>opts?{ok:false,json:async()=>({detail:'Обновите решение'})}:ok({
    ...info,moderation:[partner],items:[{...row,state:{...row.state,portal:{company:12}}}]}));
  render(<MarketingPartners {...props} sendJson={send}/>);
  fireEvent.click(await screen.findByText(/Управление рекламодателями/));
  expect(screen.queryByText('Сымитировать регистрацию')).toBeNull();
  expect(screen.queryByText('Учесть поступление')).toBeNull();
  expect(screen.getByText('Отменить заказ')).toBeEnabled();
  expect(screen.getByText('Подтвердить возврат')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Причина решения по ДемоСнаб'),{target:{value:'Завершена проверка'}});
  fireEvent.click(screen.getByText('Снять блокировку · ДемоСнаб'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Обновите решение');
  expect(screen.queryByText(/Блокировка снята/)).toBeNull();
});
