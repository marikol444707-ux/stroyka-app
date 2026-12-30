import {readFileSync} from 'fs';
import path from 'path';
import React from 'react';
import {render, screen, within, fireEvent} from '@testing-library/react';
import ClientAccountCabinet from './ClientAccountCabinet';
const snapshot = {
  account:{id:3,name:'Группа'}, companies:[], billingDocuments:[], usage:{projects:3,activeUsers:2,companies:0},
  users:[{id:1,name:'Сотрудник А',companyName:'Офис',roleLabel:'Бухгалтер'},{id:2,name:'Сотрудник Б',roleLabel:'Мастер'}],
};
const props = {API:'',C:{},card:{},btnG:{},setUser:jest.fn(),handleLogout:jest.fn()};
const original = global.fetch;
beforeEach(()=>{
  global.fetch = jest.fn(async url=>({ok:true,json:async()=>url==='/account/dashboard'?snapshot:[]}));
});
afterEach(()=>{global.fetch=original;});
test.each([['account_owner','Компании группы','Компании'],['account_admin','Команда и доступ','Пользователи']])(
  'переходы и поиск без изменения прав, %s', async(role,title,first)=>{
    render(<ClientAccountCabinet {...props} user={{role,id:1}}/>);
    expect(await screen.findByText(title)).toBeVisible();
    const nav = screen.getByRole('navigation',{name:'Разделы аккаунта'});
    const buttons = within(nav).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    expect(buttons[0]).toHaveTextContent(first);
    for (const button of buttons) {
      fireEvent.click(button);
      expect(document.getElementById(button.getAttribute('aria-controls'))).toHaveFocus();
    }
    const search = screen.getByRole('searchbox');
    fireEvent.change(search,{target:{value:'офИС'}});
    expect(screen.getByText('Сотрудник А')).toBeVisible();
    expect(screen.queryByText('Сотрудник Б')).toBeNull();
    fireEvent.change(search,{target:{value:'мастер'}});
    expect(screen.getByText('Сотрудник Б')).toBeVisible();
    fireEvent.click(screen.getByText('Сбросить'));
    expect(screen.getByText('Сотрудник А')).toBeVisible();
    fireEvent.click(screen.getByText('К разделам аккаунта'));
    expect(document.getElementById('account-menu')).toHaveFocus();
    expect(global.fetch.mock.calls.every(([,opts])=>!opts?.method || opts.method==='GET')).toBe(true);
  });
test('смена аккаунта сбрасывает сводку и поиск, при отказе доступа нет старых карточек', async()=>{
  const {rerender} = render(<ClientAccountCabinet {...props} user={{id:1,accountId:3,role:'account_owner'}}/>);
  fireEvent.change(await screen.findByRole('searchbox'),{target:{value:'офис'}});
  global.fetch=jest.fn(async()=>({ok:false,status:403,json:async()=>({detail:'Доступ изменён'})}));
  rerender(<ClientAccountCabinet {...props} user={{id:1,accountId:4,role:'account_admin'}}/>);
  expect(screen.queryByText('Сотрудник А')).toBeNull();
  expect(await screen.findByRole('alert')).toHaveTextContent('Доступ изменён');
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByText('Аккаунт активен')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
});
test('отказ при обновлении скрывает предыдущие данные до успешной повторной загрузки', async()=>{
  render(<ClientAccountCabinet {...props} user={{id:1,role:'account_owner'}}/>);
  expect(await screen.findByText('Сотрудник А')).toBeVisible();
  global.fetch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByText('Обновить'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Сервер недоступен');
  expect(screen.queryByText('Сотрудник А')).toBeNull();
  fireEvent.click(screen.getByText('Обновить'));
  expect(await screen.findByText('Сотрудник А')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});
test('отступы экрана аккаунта остаются под управлением safe-page', async()=>{
  const {container}=render(<ClientAccountCabinet {...props} user={{id:1,role:'account_owner'}}/>);
  await screen.findByText('Компании группы');
  expect(container.firstChild).toHaveClass('safe-page');
  const css = readFileSync(path.join(__dirname,'accountDay.css'),'utf8');
  const rootRules = css.match(/\.account-cabinet\s*\{[^}]*\}/g);
  expect(rootRules).toBeTruthy();
  expect(rootRules.join(' ')).not.toMatch(/\bpadding(?:-\w+)?\s*:/i);
  // Initial page padding alone cannot protect scrollIntoView destinations.
  expect(css).toMatch(/\.account-cabinet section\s*\{[^}]*scroll-margin-top:[^;}]*var\(--safe-top/);
});

function supportData(prefix, taskCount, sessionCount) {
  return {
    ...snapshot,
    followups:Array.from({length:taskCount},(_,i)=>({id:i+1,title:prefix+' Задача '+(i+1),statusLabel:'Открыта'})),
    supportSessions:Array.from({length:sessionCount},(_,i)=>({id:i+1,reason:prefix+' Сеанс '+(i+1),status:'active'})),
  };
}

test.each(['account_owner','account_admin'])('две группы поддержки раскрываются независимо, без новых запросов, %s', async role=>{
  const data = supportData('А',7,5);
  global.fetch = jest.fn(async url=>({ok:true,json:async()=>url==='/account/dashboard'?data:[]}));
  render(<ClientAccountCabinet {...props} user={{role,id:1,accountId:3}}/>);
  expect(await screen.findByText('А Задача 6')).toBeVisible();
  expect(screen.getByText('А Сеанс 4')).toBeVisible();
  expect(screen.queryByText('А Задача 7')).toBeNull();
  expect(screen.queryByText('А Сеанс 5')).toBeNull();
  const count = global.fetch.mock.calls.length;
  const tasks = screen.getByRole('button',{name:/Показать ещё.*задачи поддержки/i});
  const sessions = screen.getByRole('button',{name:/Показать ещё.*сеансы поддержки/i});
  fireEvent.click(tasks);
  expect(screen.getByText('А Задача 7')).toBeVisible();
  expect(tasks).toHaveAttribute('aria-expanded','true');
  expect(screen.queryByText('А Сеанс 5')).toBeNull();
  fireEvent.click(sessions);
  fireEvent.click(tasks);
  expect(screen.getByText('А Сеанс 5')).toBeVisible();
  expect(screen.queryByText('А Задача 7')).toBeNull();
  expect(tasks).toHaveAttribute('aria-expanded','false');
  expect(global.fetch).toHaveBeenCalledTimes(count);
});

test('смена аккаунта сбрасывает раскрытие, короткие списки без лишних действий', async()=>{
  let data=supportData('А',50,30);
  global.fetch=jest.fn(async url=>({ok:true,json:async()=>url==='/account/dashboard'?data:[]}));
  const view=accountId=><ClientAccountCabinet {...props} user={{role:'account_owner',id:1,accountId}}/>;
  const {rerender}=render(view(3));
  await screen.findByText('А Задача 1');
  expect(screen.getAllByText(/Список ограничен/)).toHaveLength(2);
  for (const button of screen.getAllByRole('button',{name:/Показать ещё/})) fireEvent.click(button);
  expect(screen.getByText('А Задача 50')).toBeVisible();
  expect(screen.getByText('А Сеанс 30')).toBeVisible();
  data=supportData('Б',7,5);
  rerender(view(4));
  await screen.findByText('Б Задача 1');
  expect(screen.queryByText('А Задача 50')).toBeNull();
  expect(screen.queryByText('Б Задача 7')).toBeNull();
  expect(screen.queryByText('Б Сеанс 5')).toBeNull();
  data=supportData('В',6,4);
  rerender(view(5));
  await screen.findByText('В Задача 6');
  expect(screen.getByText('В Сеанс 4')).toBeVisible();
  expect(screen.queryByRole('button',{name:/Показать ещё/})).toBeNull();
  expect(screen.queryByText(/Список ограничен/)).toBeNull();
});

test.each(['account_owner','account_admin'])('сеансы поддержки показывают состояние и верную дату без действий управления, %s', async role=>{
  const data = supportData('А',0,0);
  const expiresAt = '2026-12-31T18:15:00';
  data.supportSessions = [
    {id:1,reason:'Проверка',status:'closed',closedAt:'2026-12-28T22:16:07.123456',expiresAt},
    {id:2,reason:'Помощь',status:'active',expiresAt},
    {id:3,reason:'Настройка',status:'expired',expiresAt:'2026-12-20T13:45:00+03:00'},
    {id:4,reason:'Без статуса',expiresAt},
    {id:5,reason:'Новый статус',status:'pending',expiresAt},
    {id:6,reason:'Без даты',status:'closed',expiresAt},
  ];
  global.fetch = jest.fn(async url=>({ok:true,json:async()=>url==='/account/dashboard'?data:[]}));
  render(<ClientAccountCabinet {...props} user={{role,id:1,accountId:3}}/>);
  const sessions = within(await screen.findByRole('list',{name:'Сеансы поддержки'}));
  const rows = sessions.getAllByRole('listitem');
  expect(rows).toHaveLength(4);
  expect(rows[0]).toHaveTextContent(/Закрыт.*Дата закрытия · 29\.12\.2026 01:16:07 МСК/);
  expect(rows[0]).not.toHaveTextContent('31.12.2026');
  expect(rows[1]).toHaveTextContent(/Действует.*Срок действия · 31\.12\.2026 21:15:00 МСК/);
  expect(rows[2]).toHaveTextContent(/Срок истёк.*Срок действия · 20\.12\.2026 13:45:00 МСК/);
  expect(rows[3]).toHaveTextContent('Статус не указан');
  expect(rows[3]).not.toHaveTextContent('Срок действия');
  const count = global.fetch.mock.calls.length;
  fireEvent.click(screen.getByRole('button',{name:/Показать ещё.*сеансы поддержки/i}));
  const expanded = sessions.getAllByRole('listitem');
  expect(expanded[4]).toHaveTextContent('Статус не указан');
  expect(expanded[4]).not.toHaveTextContent('pending');
  expect(expanded[5]).toHaveTextContent('Дата закрытия · нет данных');
  expect(expanded[5]).not.toHaveTextContent('31.12.2026');
  expect(sessions.queryByRole('button')).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(count);
});
