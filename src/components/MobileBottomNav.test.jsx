import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import MobileBottomNav from './MobileBottomNav';

test.each([1, 99, 100, 121])('рядом со значком чата показан компактный счётчик, доступно точное число (%i)', count => {
  const {rerender} = render(<MobileBottomNav isMobile unreadMessagesCount={count} />);
  const chat = screen.getByRole('button', {name:'Чат, непрочитанных: ' + count});
  const badge = within(chat).getByText(count > 99 ? '99+' : String(count));
  expect(badge).toHaveAttribute('aria-hidden', 'true');
  expect(badge).not.toHaveStyle({position:'absolute'});

  rerender(<MobileBottomNav isMobile unreadMessagesCount={0} />);
  expect(screen.getByRole('button', {name:'Чат'})).toBe(chat);
  expect(badge).not.toBeInTheDocument();
});

test('нажатие на счётчик открывает панель чата без перехода с текущей страницы', () => {
  const setShowChatPanel = jest.fn();
  const navigateTo = jest.fn();
  render(<MobileBottomNav isMobile unreadMessagesCount={105} setShowChatPanel={setShowChatPanel} navigateTo={navigateTo} />);
  fireEvent.click(screen.getByText('99+'));
  expect(setShowChatPanel).toHaveBeenCalledTimes(1);
  expect(setShowChatPanel.mock.calls[0][0](false)).toBe(true);
  expect(navigateTo).not.toHaveBeenCalled();
});
