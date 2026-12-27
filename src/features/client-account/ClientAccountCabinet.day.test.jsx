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
});
