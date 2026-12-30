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

const supportTab = async role => {
  render(page(role));
  await screen.findByText('🏢 Активные компании');
  const tab = screen.queryByRole('button', {name:/Поддержка$/});
  if (tab) fireEvent.click(tab);
  return tab;
};

test.each(['system_owner','platform_admin','platform_support'])(
  '%s — сеансы поддержки, сроки и доступ к действиям без отправки', async role => {
    const read = global.fetch;
    const sessions = [
      {id:1, company_name:'Учебная', scope:'read_only', status:'active', expires_at:'2028-02-29T12:30:00'},
      {id:2, platform_account_name:'Группа', status:'expired', expires_at:'некорректно'},
      {id:3, company_name:'Корпус', status:'closed', closed_at:'2026-12-20T22:42:33.123456', expires_at:'2026-12-25T10:00:00'},
      {id:4, company_name:'Филиал', status:'expired', expires_at:'2026-12-23T08:15:42+03:00'},
      {id:5, company_name:'Офис', status:'closed', closed_at:'2026-12-31T21:10:02Z'},
    ];
    global.fetch = jest.fn((url, options) => url==='/system/support-sessions'
      ? Promise.resolve({ok:true,json:async()=>sessions}) : read(url,options));
    expect(await supportTab(role)).toBeTruthy();
    const active = within(screen.getByRole('article',{name:'Учебная'}));
    expect(active.getByText('Действует')).toBeVisible();
    expect(active.getByText(/29\.02\.2028/)).toHaveTextContent('29.02.2028 15:30:00 МСК');
    expect(screen.getByRole('article',{name:'Группа'})).toHaveTextContent('Срок истёк');
    expect(screen.getByRole('article',{name:'Группа'})).toHaveTextContent('Срок действия · нет данных');
    expect(screen.queryByText(/Invalid Date/)).toBeNull();
    const closed = screen.getByRole('article',{name:'Корпус'});
    expect(closed).toHaveTextContent('Закрыт');
    expect(closed).toHaveTextContent('Дата закрытия · 21.12.2026 01:42:33 МСК');
    expect(screen.getByRole('article',{name:'Филиал'})).toHaveTextContent('23.12.2026 08:15:42 МСК');
    expect(screen.getByRole('article',{name:'Офис'})).toHaveTextContent('01.01.2027 00:10:02 МСК');
    expect(closed).not.toHaveTextContent('25.12.2026');
    const manage = role !== 'platform_support';
    for (const label of ['Аккаунт клиента','Компания','Вид помощи','Срок в часах','Причина и согласование']) {
      expect(Boolean(screen.queryByLabelText(label))).toBe(manage);
    }
    expect(screen.queryAllByRole('button',{name:/Закрыть сеанс/})).toHaveLength(manage ? 1 : 0);
    expect(Boolean(screen.queryByRole('button',{name:/Открыть режим поддержки/}))).toBe(manage);
    expect(global.fetch.mock.calls.every(([,o])=>!o?.method || o.method==='GET')).toBe(true);
  }
);

test('биллинг не видит сеансы поддержки и не запрашивает их', async () => {
  expect(await supportTab('billing_admin')).toBeNull();
  expect(global.fetch.mock.calls.some(([url])=>url==='/system/support-sessions')).toBe(false);
});

test.each(['http', 'network'])('ошибка получения сеансов отличается от пустого списка (%s)', async mode => {
  const read = global.fetch;
  let failed = true;
  global.fetch = jest.fn((url,o)=>url==='/system/support-sessions' && failed
    ? (mode === 'http' ? Promise.resolve({ok:false, status:503}) : Promise.reject(new Error('offline'))) : read(url,o));
  await supportTab('platform_support');
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить сеансы поддержки');
  expect(screen.queryByText(/Режим поддержки \(0\)/)).toBeNull();
  failed = false;
  fireEvent.click(screen.getByRole('button',{name:'Загрузить сеансы повторно'}));
  expect(await screen.findByText('Сеансов поддержки пока нет')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});
