import { act, fireEvent, render, screen } from '@testing-library/react';
import SystemOwnerCabinet from './SystemOwnerCabinet';

const original = global.fetch;
const tasks = [
  {id:1, title:'Вчера', dueDate:'2026-12-30', status:'waiting'},
  {id:2, title:'Последний день года', dueDate:'2026-12-31', status:'open'},
  {id:3, title:'Январь', dueDate:'2027-01-01', status:'contacted'},
  {id:4, title:'Ещё одна', dueDate:'2027-01-01', status:'open'},
  {id:5, title:'Без срока', status:'waiting'},
  {id:6, title:'Завершена', dueDate:'2026-12-30', status:'done'},
  {id:7, title:'Отменена', dueDate:'2027-01-01', status:'cancelled'},
];

async function queueAt(instant,role) {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(instant));
  global.fetch = jest.fn(async url=>({ok:true,json:async()=>url.startsWith('/system/followups?')
    ? tasks : ({'/system/dashboard':{},'/system/companies':[], '/system/service':{},'/health':{}}[url] || [])}));
  render(<SystemOwnerCabinet API="" user={{id:10,role}} C={{}} badge={()=>({})} card={{}} btnG={{}}/>);
  fireEvent.click(await screen.findByRole('button',{name:/Рабочая очередь/}));
  await screen.findByRole('article',{name:'Последний день года'});
}

afterEach(()=>{
  global.fetch=original;
  jest.useRealTimers();
});

test.each(['system_owner','platform_admin','platform_support','billing_admin'])(
  '%s — очередь и дата новой задачи после полуночи по Москве', async role=>{
    await queueAt('2026-12-31T21:10:00Z',role);
    expect(screen.getByText('открытых 5')).toBeVisible();
    expect(screen.getByText('сегодня 2')).toBeVisible();
    expect(screen.getByText('просрочено 2')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'+ Задача'}));
    expect(screen.getByLabelText('Срок следующего контакта (МСК)')).toHaveValue('2027-01-01');
    expect(global.fetch.mock.calls.every(([,o])=>!o?.method || o.method==='GET')).toBe(true);
  }
);

test('открытая очередь меняет день без загрузки данных и сохраняет введённую дату',async()=>{
  await queueAt('2026-12-31T20:59:55Z','platform_support');
  expect(screen.getByText('сегодня 1')).toBeVisible();
  expect(screen.getByText('просрочено 1')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'+ Задача'}));
  const due = screen.getByLabelText('Срок следующего контакта (МСК)');
  expect(due).toHaveValue('2026-12-31');
  fireEvent.change(due,{target:{value:'2027-01-06'}});
  const count = global.fetch.mock.calls.length;
  act(()=>{ jest.advanceTimersByTime(6000); });
  expect(screen.getByText('сегодня 2')).toBeVisible();
  expect(screen.getByText('просрочено 2')).toBeVisible();
  expect(due).toHaveValue('2027-01-06');
  expect(global.fetch).toHaveBeenCalledTimes(count);
});
