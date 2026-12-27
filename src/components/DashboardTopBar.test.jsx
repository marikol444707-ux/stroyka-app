import React from 'react';
import { render } from '@testing-library/react';
import DashboardTopBar from './DashboardTopBar';

const props = {
  C: { bgGray: '#111827', border: '#334155', textSec: '#cbd5e1', danger: '#ef4444' },
  btnG: {},
  btnO: {},
  companyContext: {},
  darkMode: true,
  myNotifications: () => [],
  notifications: [],
  setDarkMode: jest.fn(),
  setNotifications: jest.fn(),
  setShowAiAssistant: jest.fn(),
  setShowChatPanel: jest.fn(),
  setShowNotifications: jest.fn(),
  setShowQuickActions: jest.fn(),
  setSidebarVisible: jest.fn(),
  setUser: jest.fn(),
  toggleNotifications: jest.fn(),
  user: { role: 'директор' },
};

describe('DashboardTopBar', () => {
  it('does not clip the desktop notifications dropdown', () => {
    const { container } = render(<DashboardTopBar {...props} />);

    expect(container.firstChild.style.overflow).toBe('visible');
  });

  it('uses compact spacing on mobile', () => {
    const { container } = render(<DashboardTopBar {...props} isMobile />);

    expect(container.firstChild.style.marginBottom).toBe('12px');
    expect(container.firstChild.style.gap).toBe('8px');
  });
});

test('mobile shortcuts have names and dispatch to the correct panel', () => {
  const {getByRole} = render(<DashboardTopBar {...props} isMobile unreadNotifications={3}/>);
  const notify = getByRole('button', {name:/Уведомления.*3/});
  expect(notify).toHaveAttribute('aria-expanded','false');
  notify.click();
  expect(props.toggleNotifications).toHaveBeenCalledTimes(1);
  expect(props.setShowChatPanel).not.toHaveBeenCalled();
  getByRole('button',{name:'Чат'}).click();
  expect(props.setShowChatPanel).toHaveBeenCalledTimes(1);
  getByRole('button',{name:'Быстрые действия'}).click();
  expect(props.setShowQuickActions).toHaveBeenCalledWith(true);
});

test('director day keeps quick actions and theme toggle on phones', () => {
  const setDarkMode = jest.fn();
  const setShowQuickActions = jest.fn();
  const {getByRole} = render(<DashboardTopBar {...props} emerald isMobile
    setDarkMode={setDarkMode} setShowQuickActions={setShowQuickActions}/>);
  expect(getByRole('heading', {name:'Ваш рабочий день'})).toBeVisible();
  getByRole('button', {name:'Светлая тема'}).click();
  expect(setDarkMode.mock.calls[0][0](true)).toBe(false);
  getByRole('button', {name:'Быстрые действия'}).click();
  expect(setShowQuickActions).toHaveBeenCalledWith(true);
});

test('emerald header shows the title of the active cabinet', () => {
  const {getByRole} = render(<DashboardTopBar {...props} emerald dayTitle="Кабинет заместителя"/>);
  expect(getByRole('heading',{name:'Кабинет заместителя'})).toBeVisible();
});
