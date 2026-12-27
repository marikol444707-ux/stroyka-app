import React from 'react';
import {fireEvent, render, renderHook, screen} from '@testing-library/react';
import {ROLES} from '../../constants/roles';
import {buildAppMenuItems} from '../../components/AppMenuItems';
import AppSidebar from '../../components/AppSidebar';
import MobileBottomNav from '../../components/MobileBottomNav';
import {buildAppShellSharedContext} from '../app-shell/appShellSharedContext';
import {useAppNavigationRuntime} from './appNavigationRuntime';

const workspaces = [
  ['прораб', 'projects'],
  ['сметчик', 'estimates'],
  ['снабженец', 'supply'],
  ['кладовщик', 'warehouse'],
];

function navigation(role, isMobile) {
  const user = {id: 1, role};
  const actions = {setActivePage: jest.fn()};
  for (const key of [
    'setShowForm', 'setExpandedProject', 'setExpandedClient', 'setEditingItem', 'setEditingPlItem',
    'setShowPiecework', 'setSelectedPricelist', 'setPricelistItems', 'setShowInvites', 'setShowOffers',
    'setShowSearch', 'setGlobalSearch', 'setShowArchive', 'setSelectedInventory', 'setSidebarVisible',
    'setSelectedWarehouseProject', 'setInlineEditPl', 'setShowRoomForm',
  ]) actions[key] = jest.fn();
  const {result} = renderHook(() => useAppNavigationRuntime({ROLES, state: {user, isMobile}, actions}));
  const {menuItems, safeNavigateTo} = buildAppShellSharedContext({
    user, allMenuItems: buildAppMenuItems(), coreRuntime: result.current,
  });
  return {user, menuItems, navigateTo: safeNavigateTo, setActivePage: actions.setActivePage};
}

describe.each(workspaces)('Главная — %s', (role, section) => {
  test.each([true, false])('возврат из рабочего раздела, телефон %s', isMobile => {
    const {user, menuItems, navigateTo, setActivePage} = navigation(role, isMobile);
    navigateTo(section);
    expect(setActivePage).toHaveBeenCalledWith(section);
    const Menu = isMobile ? MobileBottomNav : AppSidebar;
    const view = activePage => <Menu {...{user, isMobile, menuItems, navigateTo, activePage}} />;
    const {rerender} = render(view(section));
    const home = () => screen.getByRole('button', {name: 'Главная'});
    expect(home()).not.toHaveAttribute('aria-current');
    fireEvent.click(home());
    expect(setActivePage).toHaveBeenLastCalledWith('dashboard');
    rerender(view('dashboard'));
    expect(home()).toHaveAttribute('aria-current', 'page');
    for (const page of ['accounting', 'analytics', 'users', 'settings']) navigateTo(page);
    expect(setActivePage).toHaveBeenCalledTimes(2);
  });
});

test('самостоятельные кабинеты и CRM не получают общую главную', () => {
  const otherRoles = Object.keys(ROLES).filter(role =>
    !['директор','зам_директора','главный_инженер','бухгалтер'].includes(role)
    && !workspaces.some(([name]) => name === role));
  for (const role of otherRoles) expect(ROLES[role]).not.toContain('dashboard');
});
