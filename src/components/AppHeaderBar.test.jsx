import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AppHeaderBar from './AppHeaderBar';

test.each([
  [false, '#006b51', '#fff'],
  [true, '#75e3bd', '#0b1c1a'],
])('quick actions follow the active theme (darkMode=%s) and still open the menu', (darkMode, backgroundColor, color) => {
  const open = jest.fn();
  render(<AppHeaderBar activePage="projects" darkMode={darkMode} setShowQuickActions={open}/>);
  const quick = screen.getByRole('button', {name:'Быстрые действия'});
  expect(quick).toHaveStyle({backgroundColor, color});
  fireEvent.click(quick);
  expect(open).toHaveBeenCalledWith(true);
});

test('mobile counters share a legible badge, preserve exact counts for screen readers and clear independently', () => {
  const toggle = jest.fn();
  const view = (chat, bell) => <AppHeaderBar isMobile activePage="projects" unreadMessagesCount={chat}
    unreadNotifications={bell} setShowChatPanel={toggle}/>;
  const {rerender} = render(view(108, 101));
  const chat = screen.getByRole('button', {name:'Чат, непрочитанных: 108'});
  const bell = screen.getByRole('button', {name:'Уведомления, непрочитанных: 101'});
  for (const button of [chat, bell]) {
    expect(within(button).getByText('99+')).toHaveStyle({backgroundColor:'#a92337', color:'#fff'});
  }
  expect(screen.getByRole('group', {name:'Инструменты раздела'})).not.toHaveStyle({overflow:'hidden'});
  fireEvent.click(chat);
  expect(toggle.mock.calls[0][0](false)).toBe(true);
  rerender(view(0, 2));
  expect(screen.getByRole('button', {name:'Чат'})).toHaveTextContent(/^$/);
  expect(within(bell).getByText('2')).toBeInTheDocument();
  rerender(view(1, 0));
  expect(within(chat).getByText('1')).toBeInTheDocument();
  expect(bell).toHaveTextContent(/^$/);
});
