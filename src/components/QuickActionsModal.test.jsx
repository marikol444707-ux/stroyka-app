import '@testing-library/jest-dom';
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

test('переход на склад сначала сбрасывает старый объект, затем привязывает чистую форму',()=>{
  const select=jest.fn(),draft=jest.fn(),show=jest.fn();
  render(<QuickActionsModal showQuickActions user={{role:'прораб'}} projects={[{id:5,name:'Лицей'}]}
    setShowQuickActions={jest.fn()} navigateTo={()=>select(null)} setSelectedWarehouseProject={select}
    setShowTransferForm={show} setNewTransfer={draft}/>);
  fireEvent.click(screen.getByRole('button',{name:'Передать материал'}));
  expect(select).toHaveBeenLastCalledWith('Лицей');
  expect(draft).toHaveBeenCalledWith(expect.objectContaining({fromLocation:'Лицей',items:[]}));
  expect(show).toHaveBeenCalledWith(true);
});

test('Tab и Shift+Tab остаются в окне, Escape возвращает фокус к кнопке открытия', () => {
  function Example() {
    const [open, setOpen] = React.useState(false);
    return <>
      <button onClick={()=>setOpen(true)}>Открыть</button>
      <QuickActionsModal showQuickActions={open} user={{role:'директор'}} setShowQuickActions={setOpen}/>
    </>;
  }
  render(<Example/>);
  const trigger = screen.getByRole('button', {name:'Открыть'});
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', {name:'Быстрые действия'});
  const close = within(dialog).getByRole('button', {name:'Закрыть быстрые действия'});
  const last = within(dialog).getAllByRole('button').slice(-1)[0];
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, {key:'Tab', shiftKey:true});
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, {key:'Tab'});
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, {key:'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', {name:'Закрыть быстрые действия'}));
  expect(trigger).toHaveFocus();
});

test('меню компании не добавляет складские действия без раздела склада', () => {
  const props = {showQuickActions:true, companyMode:'company', companyId:5, user:{role:'прораб',id:2}};
  const {rerender} = render(<QuickActionsModal {...props} menuItems={[{id:'projects'}]}/>);
  expect(screen.queryByRole('button', {name:'Передать материал'})).toBeNull();
  expect(screen.queryByRole('button', {name:'Принять товар'})).toBeNull();
  rerender(<QuickActionsModal {...props} menuItems={[{id:'warehouse'}]}/>);
  expect(screen.getByRole('button', {name:'Передать материал'})).toBeInTheDocument();
  expect(screen.getByRole('button', {name:'Принять товар'})).toBeInTheDocument();
});
