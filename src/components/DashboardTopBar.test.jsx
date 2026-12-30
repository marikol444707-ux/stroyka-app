import React from 'react';
import { render, screen, within } from '@testing-library/react';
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
    render(<DashboardTopBar {...props} />);

    expect(screen.getByRole('group', {name:'Панель рабочего дня'}).style.overflow).toBe('visible');
  });

  it('uses compact spacing on mobile', () => {
    render(<DashboardTopBar {...props} isMobile />);

    const panel = screen.getByRole('group', {name:'Панель рабочего дня'});
    expect(panel.style.marginBottom).toBe('12px');
    expect(panel.style.gap).toBe('8px');
  });
});

test('mobile shortcuts have names and dispatch to the correct panel', () => {
  render(<DashboardTopBar {...props} isMobile unreadNotifications={3}/>);
  const notify = screen.getByRole('button', {name:/Уведомления.*3/});
  expect(notify).toHaveAttribute('aria-expanded','false');
  notify.click();
  expect(props.toggleNotifications).toHaveBeenCalledTimes(1);
  expect(props.setShowChatPanel).not.toHaveBeenCalled();
  screen.getByRole('button',{name:'Чат'}).click();
  expect(props.setShowChatPanel).toHaveBeenCalledTimes(1);
  screen.getByRole('button',{name:'Быстрые действия'}).click();
  expect(props.setShowQuickActions).toHaveBeenCalledWith(true);
});

test('director day keeps quick actions and theme toggle on phones', () => {
  const setDarkMode = jest.fn();
  const setShowQuickActions = jest.fn();
  render(<DashboardTopBar {...props} emerald isMobile
    setDarkMode={setDarkMode} setShowQuickActions={setShowQuickActions}/>);
  expect(screen.getByRole('heading', {name:'Ваш рабочий день'})).toBeVisible();
  screen.getByRole('button', {name:'Светлая тема'}).click();
  expect(setDarkMode.mock.calls[0][0](true)).toBe(false);
  screen.getByRole('button', {name:'Быстрые действия'}).click();
  expect(setShowQuickActions).toHaveBeenCalledWith(true);
});

test('emerald header shows the title of the active cabinet', () => {
  render(<DashboardTopBar {...props} emerald dayTitle="Кабинет заместителя"/>);
  expect(screen.getByRole('heading',{name:'Кабинет заместителя'})).toBeVisible();
});

test('day header announces exact chat totals, keeps counts separate and clears the badge', () => {
  const setShowChatPanel = jest.fn();
  const view = count => <DashboardTopBar {...props} emerald isMobile unreadMessagesCount={count}
    unreadNotifications={4} setShowChatPanel={setShowChatPanel}/>;
  const {rerender} = render(view(121));
  const chat = screen.getByRole('button', {name:'Чат, непрочитанных: 121'});
  const bell = screen.getByRole('button', {name:'Уведомления, непрочитанных: 4'});
  expect(chat).toHaveTextContent('99+');
  expect(within(chat).getByText('99+')).toHaveAttribute('aria-hidden', 'true');
  expect(bell).toHaveStyle({color:'currentColor'});
  chat.click();
  expect(setShowChatPanel.mock.calls[0][0](false)).toBe(true);
  rerender(view(99));
  expect(screen.getByRole('button', {name:'Чат, непрочитанных: 99'})).toHaveTextContent(/^99$/);
  rerender(view(0));
  expect(screen.getByRole('button', {name:'Чат'})).toHaveTextContent(/^$/);
  expect(bell).toHaveTextContent(/^4$/);
});
