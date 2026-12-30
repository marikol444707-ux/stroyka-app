import { readFileSync } from 'fs';
import path from 'path';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import AppSidebar from './AppSidebar';
import { buildAppMenuItems } from './AppMenuItems';
import { businessDate } from '../utils/moscowTime';

const makeProps = (overrides = {}) => ({
  isMobile: false,
  sidebarVisible: true,
  setSidebarVisible: jest.fn(),
  user: { id: 1, name: 'QA Снабженец', role: 'снабженец' },
  roleLabels: { снабженец: 'Снабженец' },
  menuItems: [
    { id: 'warehouse', label: 'Склад', icon: '📦' },
    { id: 'supply', label: 'Снабжение', icon: '🛒' },
  ],
  supplyRequests: [],
  activePage: 'warehouse',
  navigateTo: jest.fn(),
  handleLogout: jest.fn(),
  ...overrides,
});

test('sidebar exposes stable native navigation buttons and active page', () => {
  const props = makeProps();
  render(<AppSidebar {...props} />);

  const warehouse = screen.getByRole('button', { name: 'Склад' });
  expect(warehouse).toHaveAttribute('type', 'button');
  expect(warehouse).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: 'Снабжение' })).not.toHaveAttribute('aria-current');

  fireEvent.click(warehouse);
  expect(props.navigateTo).toHaveBeenCalledWith('warehouse');
  expect(props.setSidebarVisible).not.toHaveBeenCalled();
});

test('mobile navigation closes the sidebar after selecting a page', () => {
  const props = makeProps({ isMobile: true });
  render(<AppSidebar {...props} />);

  fireEvent.click(screen.getByRole('button', { name: 'Снабжение' }));
  expect(props.navigateTo).toHaveBeenCalledWith('supply');
  expect(props.setSidebarVisible).toHaveBeenCalledWith(false);
});

test('account card opens the profile dialog with delete action', () => {
  const props = makeProps({ API: '' });
  render(<AppSidebar {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Аккаунт' }));
  expect(screen.getByRole('dialog', { name: 'Аккаунт' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Удалить аккаунт' })).toBeInTheDocument();
});

test('logout is an accessible button and preserves logout behavior', () => {
  const props = makeProps();
  render(<AppSidebar {...props} />);

  const logout = screen.getByRole('button', { name: 'Выйти' });
  expect(logout).toHaveAttribute('type', 'button');
  fireEvent.click(logout);
  expect(props.handleLogout).toHaveBeenCalledTimes(1);
});

test('the single People menu item is active on the existing access page', () => {
  const props = makeProps({activePage:'users',menuItems:buildAppMenuItems().filter(item => ['personnel','users'].includes(item.id))});
  render(<AppSidebar {...props}/>);
  const people = screen.getByRole('button', {name:'Люди'});
  expect(people).toHaveAttribute('aria-current','page');
  expect(screen.queryByRole('button', {name:'Пользователи'})).not.toBeInTheDocument();
  fireEvent.click(people);
  expect(props.navigateTo).toHaveBeenCalledWith('personnel');
});


test('Control menu follows selected company role without adding any page', () => {
  const menuItems = buildAppMenuItems().filter(item => ['analytics','accounting','activitylog'].includes(item.id));
  const props=makeProps({user:{role:'директор'},activePage:'activitylog',menuItems});
  const {rerender}=render(<AppSidebar {...props}/>);
  const entry=screen.getByRole('button',{name:'Контроль'});
  expect(entry).toHaveAttribute('aria-current','page');
  expect(screen.queryByRole('button',{name:'Журнал'})).not.toBeInTheDocument();
  fireEvent.click(entry);
  expect(props.navigateTo).toHaveBeenCalledWith('analytics');
  rerender(<AppSidebar {...props} companyContext={{selectedCompany:{role:'бухгалтер'}}} activePage="accounting" menuItems={menuItems.filter(item=>item.id==='accounting')}/>);
  expect(screen.queryByRole('button',{name:'Контроль'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Бухгалтерия'})).toHaveAttribute('aria-current','page');
});

test('CRM sidebar reads the current queue including an empty queue without an extra request', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-29T21:01:00Z'));
  const previous = global.fetch;
  global.fetch = jest.fn(async () => ({ok:true,json:async () => []}));
  const props = makeProps({activePage:'crm',menuItems:[{id:'crm',label:'CRM'}],
    user:{id:1,role:'менеджер_crm'},companyContext:{mode:'company',selectedCompanyId:1}});
  const today = businessDate();
  try {
    const {rerender} = render(<AppSidebar {...props} crmLeads={[{nextContactAt:today}]}/>);
    expect(screen.getByLabelText(/1 обращений/)).toBeInTheDocument();
    expect(screen.getAllByText('1')).toHaveLength(1);
    rerender(<AppSidebar {...props} crmLeads={[]}/>);
    expect(screen.queryByLabelText(/обращений/)).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  } finally { global.fetch = previous; jest.useRealTimers(); }
});

test('CRM sidebar ignores delayed counts from the previous company on other pages', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-29T21:01:00Z'));
  const previous = global.fetch;
  const requests = [];
  global.fetch = jest.fn(() => new Promise(resolve => requests.push(rows => resolve({ok:true,json:async () => rows}))));
  const props = id => makeProps({activePage:'site',menuItems:[{id:'crm',label:'CRM'}],
    user:{id:1,role:'менеджер_crm'},companyContext:{mode:'company',selectedCompanyId:id}});
  const due = {nextContactAt:businessDate()};
  try {
    const {rerender} = render(<AppSidebar {...props(1)}/>);
    rerender(<AppSidebar {...props(2)}/>);
    expect(requests).toHaveLength(2);
    await act(async () => { requests[1]([due]); });
    await act(async () => { requests[0]([due,due]); });
    expect(screen.getByLabelText(/1 обращений/)).toBeInTheDocument();
    rerender(<AppSidebar {...props(3)}/>);
    expect(screen.queryByLabelText(/обращений/)).toBeNull();
  } finally { global.fetch = previous; jest.useRealTimers(); }
});

test('supply badge stays capped independently of CRM', () => {
  const props = makeProps({
    user: {id:1, role:'директор'},
    supplyRequests: Array(100).fill({status:'Подтверждена прорабом'}),
  });
  const {rerender} = render(<AppSidebar {...props}/>);
  expect(screen.getByRole('button', {name:'Снабжение'})).toHaveTextContent('99+');
  rerender(<AppSidebar {...props} supplyRequests={[]}/>);
  expect(screen.queryByText('99+')).toBeNull();
});

test('sidebar highlights only the current page and keeps role and counter text legible', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync(path.join(__dirname, 'AppSidebar.css'), 'utf8');
  document.head.appendChild(style);
  try {
    const props = makeProps({
      user: {id:1, role:'прораб'},
      roleLabels: {прораб:'Прораб'},
      supplyRequests: [{status:'Новая'}],
    });
    const {rerender} = render(<AppSidebar {...props}/>);
    const supply = screen.getByRole('button', {name:'Снабжение'});
    const warehouse = screen.getByRole('button', {name:'Склад'});
    const currentColor = 'rgb(117, 227, 189)';
    expect(getComputedStyle(warehouse).backgroundColor).toBe(currentColor);
    expect(getComputedStyle(screen.getByText('Прораб')).color).toBe('rgb(181, 208, 200)');
    expect(getComputedStyle(screen.getByText('1')).backgroundColor).toBe('rgb(169, 35, 55)');
    rerender(<AppSidebar {...props} activePage="supply" isMobile/>);
    expect(getComputedStyle(supply).backgroundColor).toBe(currentColor);
    expect(getComputedStyle(warehouse).backgroundColor).not.toBe(currentColor);
  } finally {
    style.remove();
  }
});

test('only the closed mobile drawer is excluded from keyboard navigation', () => {
  const sidebarRef = React.createRef();
  const props = makeProps({sidebarRef, isMobile:true, sidebarVisible:false});
  const {rerender} = render(<AppSidebar {...props}/>);
  expect(sidebarRef.current).toHaveAttribute('inert');
  rerender(<AppSidebar {...props} sidebarVisible/>);
  expect(sidebarRef.current).not.toHaveAttribute('inert');
  fireEvent.click(screen.getByRole('button', {name:'Склад'}));
  expect(props.navigateTo).toHaveBeenCalledWith('warehouse');
  expect(props.setSidebarVisible).toHaveBeenCalledWith(false);
  rerender(<AppSidebar {...props}/>);
  expect(sidebarRef.current).toHaveAttribute('inert');
  rerender(<AppSidebar {...props} isMobile={false}/>);
  expect(sidebarRef.current).not.toHaveAttribute('inert');
});

function PhoneMenu({mobile = true, navigateTo}) {
  const [visible, setVisible] = React.useState(false);
  const props = makeProps({isMobile:mobile, sidebarVisible:visible, setSidebarVisible:setVisible, navigateTo});
  return <>
    <AppSidebar {...props}/>
    <button type="button" onClick={() => setVisible(true)}>Открыть меню</button>
  </>;
}

test('mobile drawer keeps keyboard navigation inside and returns focus on dismissal', () => {
  const openPage = jest.fn();
  render(<PhoneMenu navigateTo={openPage}/>);
  const opener = screen.getByRole('button', {name:'Открыть меню'});
  opener.focus();
  fireEvent.click(opener);
  const close = screen.getByRole('button', {name:'Закрыть меню'});
  const logout = screen.getByRole('button', {name:'Выйти'});
  expect(screen.getByRole('dialog', {name:'Разделы'})).toHaveAttribute('aria-modal','true');
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, {key:'Tab', shiftKey:true});
  expect(logout).toHaveFocus();
  fireEvent.keyDown(logout, {key:'Tab'});
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, {key:'Escape'});
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
  fireEvent.click(opener);
  fireEvent.click(screen.getByRole('button', {name:'Закрыть меню'}));
  expect(opener).toHaveFocus();
  expect(openPage).not.toHaveBeenCalled();
});

test('desktop navigation stays visible and returning to mobile does not reopen a drawer', () => {
  const {rerender} = render(<PhoneMenu/>);
  fireEvent.click(screen.getByRole('button', {name:'Открыть меню'}));
  expect(screen.getByRole('dialog', {name:'Разделы'})).toBeVisible();
  rerender(<PhoneMenu mobile={false}/>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('navigation', {name:'Меню'})).toBeVisible();
  rerender(<PhoneMenu/>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('mobile profile opens on Close and returns focus to the account in the drawer', () => {
  render(<PhoneMenu/>);
  fireEvent.click(screen.getByRole('button', {name:'Открыть меню'}));
  const account = screen.getByRole('button', {name:'Аккаунт'});
  fireEvent.click(account);
  const close = screen.getByRole('button', {name:'Закрыть'});
  expect(close).toHaveFocus();
  fireEvent.click(close);
  expect(account).toHaveFocus();
  fireEvent.keyDown(account, {key:'Escape'});
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
