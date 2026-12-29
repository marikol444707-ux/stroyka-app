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

test.each(['system_owner','platform_admin','platform_support','billing_admin'])(
  '%s — срок, действия и возврат из рабочей очереди без отправки', async role => {
    const read = global.fetch;
    const queue = [
      {id:41, title:'Связаться по заявке', dueDate:'2028-02-29', companyName:'Ангар', status:'open',
        contactValue:'контакт'.repeat(30), responsibleName:'ответственный'.repeat(15)},
      {id:42, title:'Задача завершена', status:'done'},
      {id:43, title:'Задача отменена', status:'cancelled', dueDate:'уточняется'},
    ];
    global.fetch = jest.fn(async (url, options) => url.startsWith('/system/followups?')
      ? {ok:true, json:async()=>queue} : read(url, options));
    render(page(role));
    await screen.findByText('🏢 Активные компании');
    fireEvent.click(screen.getByRole('button',{name:/Рабочая очередь/}));
    const task = within(screen.getByRole('article',{name:queue[0].title}));
    expect(task.getByText('29.02.2028')).toHaveAttribute('datetime',queue[0].dueDate);
    expect(task.getByText(/контактко/)).toHaveTextContent(queue[0].contactValue);
    expect(task.getByText(/Ответственный:/)).toHaveTextContent(queue[0].responsibleName);
    expect(task.getAllByRole('button').map(b=>b.textContent)).toEqual(['Связались','Ждем','Закрыть','Дата']);
    for (const item of queue.slice(1)) {
      const row = within(screen.getByRole('article',{name:item.title}));
      expect(row.queryByRole('button')).toBeNull();
      expect(row.getByText(item.dueDate || 'не указан')).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button',{name:'К обзору'}));
    expect(screen.getByRole('button',{name:/Рабочая очередь/})).toBeVisible();
    expect(global.fetch.mock.calls.every(([,options])=>!options?.method || options.method==='GET')).toBe(true);
  }
);
