import {act, fireEvent, render, screen, within} from '@testing-library/react';
import PlatformDay from './PlatformDay';
import SystemOwnerCabinet from './SystemOwnerCabinet';

const original = global.fetch;
const page = role => <SystemOwnerCabinet API="" user={{id:10,role}} C={{}} badge={()=>({})} card={{}} btnG={{}} />;
beforeEach(()=>{
  global.fetch = jest.fn(async url=>({ok:true, json:async()=>({
    '/system/dashboard':{openFollowups:4,newDemoRequests:2,paymentExpiring:0},
    '/system/companies':[{id:6,name:'Тест',platform_account_id:2},{id:7,name:'Тест 2',platform_account_id:2}],
    '/system/service':{}, '/health':{},
  }[url] || [])}));
});
afterEach(()=>{global.fetch=original;});

test.each([
  ['system_owner','Обзор платформы','Клиентских аккаунтов — 1',['Аккаунты/компании','Система','Задачи']],
  ['platform_admin','Обслуживание аккаунтов','Новых заявок — 2',['Аккаунты/компании','Демо-заявки','Задачи']],
  ['platform_support','Поддержка клиентов','Открытых задач — 4',['Задачи','Поддержка','Доступ поддержки']],
  ['billing_admin','Расчёты за сервис','Подписки истекают в ближайшие 7 дней — 0',['Платежи','Тарифы','Задачи']],
])('%s — быстрые переходы, возврат и счётчики', async (role,title,metric,targets)=>{
  render(page(role));
  await screen.findByText('🏢 Активные компании');
  const shortcuts = () => within(screen.getByRole('region',{name:title})).getAllByRole('button');
  expect(shortcuts()).toHaveLength(targets.length);
  expect(screen.getByRole('region',{name:title})).toHaveTextContent(metric);
  for (const [index,label] of targets.entries()) {
    await act(async()=>{ fireEvent.click(shortcuts()[index]); });
    expect(screen.getByRole('button',{pressed:true})).toHaveTextContent(label);
    const back = screen.getByRole('button',{name:'К обзору'});
    expect(back).toHaveFocus();
    fireEvent.click(back);
    expect(screen.getByRole('heading',{name:title})).toHaveFocus();
  }
  expect(global.fetch.mock.calls.every(([,options])=>!options?.method || options.method==='GET')).toBe(true);
});

test('при смене роли финансовая форма закрыта и прежние счётчики очищены', async()=>{
  const {rerender} = render(page('billing_admin'));
  await screen.findByText('🏢 Активные компании');
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/Счета и оплаты/}));});
  fireEvent.click(screen.getByText('+ Зачислить платеж'));
  global.fetch = jest.fn(async()=>({ok:false,status:403}));
  rerender(page('platform_support'));
  expect(screen.queryByText('+ Зачислить платеж')).toBeNull();
  expect(screen.queryByText('Счета и оплаты')).toBeNull();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByRole('region',{name:'Поддержка клиентов'})).toHaveTextContent('Открытых задач — нет данных');
  expect(global.fetch.mock.calls.some(([url])=>url.includes('/system/payments'))).toBe(false);
});

test('сокращённое меню не даёт открыть платёж и не превращает неизвестное количество в ноль', ()=>{
  const select=jest.fn();
  render(<PlatformDay role="billing_admin" tab="dashboard" select={select} tabs={[{id:'dashboard'},{id:'followups'}]}/>);
  const only=screen.getByRole('button');
  expect(only).toHaveTextContent('Открытых задач — нет данных');
  fireEvent.click(only);
  expect(select).toHaveBeenCalledWith('followups');
});
