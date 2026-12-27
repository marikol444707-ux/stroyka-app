import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import AppSidebar from './AppSidebar';
import { buildAppMenuItems } from './AppMenuItems';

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
