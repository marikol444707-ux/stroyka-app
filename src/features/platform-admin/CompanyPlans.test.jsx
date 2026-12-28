import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CompanyPlans from './CompanyPlans';
import SystemOwnerCabinet from './SystemOwnerCabinet';

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
const companies = [
  {id:2, name:'Мосты', inn:'1001', platform_account_id:7,plan:'starter'},
  {id:3, name:'Мосты', inn:'1002', platform_account_id:7,plan:'demo'},
  {id:1, name:'Системная', platform_account_id:1},
  {id:4, name:'Учебная', platform_account_id:7, is_demo:true},
];
const tariffs = [{id:'demo',name:'Демо',monthlyFee:0},{id:'starter',name:'Старт',monthlyFee:19900}];
const current = {companyId:2, accountId:7, companyName:'Мосты', inn:'1001', plan:'starter',
  monthlyFee:'19900.00',maxUsers:15,maxProjects:3,trialUntil:'',paidUntil:''};
const quote = {before:current, after:{...current,monthlyFee:'17412.50'}, price:'19900.00',
  savings:'2487.50',discount:'12.50',usage:{maxProjects:2,maxUsers:10}, blocked:''};
const ok = data => ({ok:true,json:async()=>data});
const report = (url,patch={}) => ok({month:url.split('month=')[1],companyId:2,current,
  pricing:{price:'19900.00',discount:'0.00'},total:'33.00', count:1,services:true,
  rows:[{name:'Места',amount:'33.00'}],...patch});
const props = {companies,tariffs,API:'/api',canEdit:true,selected:2,select:jest.fn(),onReload:jest.fn()};

test('discount needs an explicit server preview and confirmation for the exact company',async()=>{
  global.fetch=jest.fn(async url=>report(url));
  const send=jest.fn().mockResolvedValueOnce(ok(quote)).mockResolvedValueOnce(ok({current:quote.after}));
  const reload=jest.fn();
  render(<CompanyPlans {...props} sendJson={send} onReload={reload}/>);
  expect(await screen.findByText('Места')).toBeInTheDocument();
  expect(screen.queryByText(/Учебная|Системная/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Скидка, %'),{target:{value:'12,5'}});
  fireEvent.click(screen.getByText('Сравнить условия'));
  expect(await screen.findByText('17 412,50 ₽')).toBeInTheDocument();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe('/system/tariffs/2/preview');
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({accountId:7,terms:{discount:'12.5'}});
  fireEvent.click(screen.getByText('Применить к компании №2'));
  await waitFor(()=>expect(reload).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[1][1].method).toBe('PUT');
  expect(JSON.parse(send.mock.calls[1][1].body).confirmation).toEqual(quote);
});

test('billing staff see receipts but cannot edit terms, mismatched receipts never render',async()=>{
  global.fetch=jest.fn(async url=>report(url));
  const {rerender}=render(<CompanyPlans {...props} canEdit={false}/>);
  expect(await screen.findByText('Места')).toBeInTheDocument();
  expect(screen.queryByText('Сравнить условия')).toBeNull();
  rerender(<CompanyPlans {...props} selected={3}/>);
  expect(await screen.findByText(/Не удалось сверить/)).toBeInTheDocument();
  expect(screen.queryByText('Места')).toBeNull();
});

test('extend demo on server and handle a concurrent edit without reporting success', async()=>{
  const demo={...current, plan:'demo', monthlyFee:'0.00',trialUntil:'2030-02-01'};
  global.fetch=jest.fn(async url=>report(url,{current:demo,pricing:{price:'0.00',discount:'0.00'}}));
  const send=jest.fn().mockResolvedValueOnce(ok({...quote,before:demo,after:{...demo,trialUntil:'2030-02-15'}}))
    .mockResolvedValueOnce({ok:false,json:async()=>({detail:'Срок изменён'})});
  render(<CompanyPlans {...props} sendJson={send}/>);
  fireEvent.click(await screen.findByText('+14 дн.'));
  fireEvent.click(screen.getByText('Сравнить условия'));
  expect(await screen.findByText('15.02.2030')).toBeInTheDocument();
  expect(JSON.parse(send.mock.calls[0][1].body).terms.trialDays).toBe(14);
  fireEvent.click(screen.getByText('Применить к компании №2'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Срок изменён');
  expect(screen.queryByText(/Сохранено для компании/)).toBeNull();
});

test('the owner can turn a blocked quote into a new invoice draft without changing the tariff',async()=>{
  const writes=[];
  global.fetch=jest.fn(async (url,options={})=>{
    if(options.method==='POST' || options.method==='PUT') writes.push(url);
    if(url==='/system/companies') return ok(companies);
    if(url==='/system/tariffs') return ok(tariffs);
    if(url.startsWith('/system/tariffs/2/receipts')) return report(url);
    if(url==='/system/tariffs/2/preview') return ok({...quote,blocked:'Нужна оплата'});
    return ok([]);
  });
  render(<SystemOwnerCabinet API="" user={{role:'system_owner',id:9}} C={{}} card={{}} btnG={{}} badge={()=>({})}/>);
  fireEvent.click(await screen.findByRole('button',{name:/Тарифы/}));
  await screen.findByText(/Мосты · ИНН 1001 · ID 2/);
  fireEvent.change(screen.getByRole('combobox',{name:'Организация'}),{target:{value:'2'}});
  fireEvent.click(await screen.findByText('Сравнить условия'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Нужна оплата');
  expect(screen.queryByText(/Применить к компании/)).toBeNull();
  fireEvent.click(screen.getByText('Подготовить счёт на месяц'));
  expect(screen.getByLabelText('Компания документа')).toHaveValue('2');
  expect(screen.getByPlaceholderText('Сумма ₽ *')).toHaveValue(17412.5);
  expect(writes).toEqual(['/system/tariffs/2/preview']);
});

test('standard annual tariff opens an explicit draft action and never writes a payment',async()=>{
  const newTariff={id:'starter_v2',name:'Старт',monthlyFee:6900,annualFee:66240,maxUsers:5,maxProjects:3};
  const proposed={...quote,after:{...current,plan:'starter_v2',monthlyFee:'6900.00'}};
  global.fetch=jest.fn(async url=>report(url));
  const send=jest.fn().mockResolvedValue(ok(proposed));
  const draft=jest.fn();
  render(<CompanyPlans {...props} tariffs={[...tariffs,newTariff]} sendJson={send} draftInvoice={draft}/>);
  fireEvent.click(await screen.findByText('Сравнить условия'));
  fireEvent.click(await screen.findByText(/Подготовить счёт на год/));
  expect(draft).toHaveBeenCalledWith(proposed,12);
  expect(send).toHaveBeenCalledTimes(1);
});
