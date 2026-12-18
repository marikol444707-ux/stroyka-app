import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import QuickActionsModal from './QuickActionsModal';

test('quick actions have named controls for projects, chat and dismissal', () => {
  const close = jest.fn(), page = jest.fn(), chat = jest.fn();
  render(<QuickActionsModal showQuickActions user={{role:'директор'}}
    setShowQuickActions={close} navigateTo={page} setActivePage={page} setShowChatPanel={chat}/>);
  const box = screen.getByRole('dialog', {name:'Быстрые действия'});
  const button = name => within(box).getByRole('button',{name});
  fireEvent.click(button('Проекты'));
  expect(page.mock.calls[0][0]).toBe('projects');
  fireEvent.click(button('Чат'));
  expect(chat).toHaveBeenCalledWith(true);
  close.mockClear();
  fireEvent.keyDown(button('Чат'),{key:'Escape'});
  fireEvent.click(button('Закрыть быстрые действия'));
  expect(close).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledWith(false);
});
