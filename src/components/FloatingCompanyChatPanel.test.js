import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';

import FloatingCompanyChatPanel from './FloatingCompanyChatPanel';


const renderPanel = (overrides = {}) => {
  const props = {
    showChatPanel: true,
    setShowChatPanel: jest.fn(),
    companyMessages: [],
    user: {name: 'Директор'},
    companyChatInput: 'Не потерять этот текст',
    setCompanyChatInput: jest.fn(),
    sendCompanyChatMessage: jest.fn().mockResolvedValue(true),
    uploadPhoto: jest.fn(),
    ...overrides,
  };
  return {props, ...render(<FloatingCompanyChatPanel {...props}/>)};
};


describe('FloatingCompanyChatPanel company isolation', () => {
  test('keeps the draft when message delivery fails', async () => {
    const {props} = renderPanel({
      sendCompanyChatMessage: jest.fn().mockResolvedValue(false),
    });

    const field = screen.getByPlaceholderText('Сообщение...');
    fireEvent.keyDown(field, {key:'Enter', isComposing:true});
    expect(props.sendCompanyChatMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(field, {key:'Enter'});

    await waitFor(() => expect(props.sendCompanyChatMessage).toHaveBeenCalledWith('Не потерять этот текст', ''));
    expect(props.setCompanyChatInput).not.toHaveBeenCalledWith('');
  });

  test('uploads a protected company-level photo outside any open project', async () => {
    const uploadPhoto = jest.fn().mockResolvedValue('/tenant-files/71/content');
    const {props} = renderPanel({uploadPhoto});
    const file = new File(['photo'], 'chat.jpg', {type: 'image/jpeg'});

    fireEvent.change(screen.getByLabelText('Файл изображения'), {
      target: {files: [file]},
    });

    await waitFor(() => expect(uploadPhoto).toHaveBeenCalledWith(file, {
      context: 'company-chat',
      preferProtectedUrl: true,
      projectScoped: false,
    }));
    expect(props.sendCompanyChatMessage).toHaveBeenCalledWith('[Фото]', '/tenant-files/71/content');
  });
});

test('quick chat has named controls and only offers supported image attachments', () => {
  const {props}=renderPanel({companyMessages:[{id:1,text:'Фото',photo_url:'https://example.invalid/external'}]});
  expect(screen.getAllByLabelText('Файл изображения')).toHaveLength(1);
  expect(screen.getByLabelText('Файл изображения')).toHaveAttribute('type','file');
  expect(screen.getByLabelText('Файл изображения')).toHaveAttribute('accept','image/*');
  expect(screen.queryByRole('img', {hidden:true})).toBeNull();
  screen.getByRole('button',{name:'Прикрепить фото'});
  screen.getByRole('button',{name:'Отправить сообщение'});
  fireEvent.click(screen.getByRole('button',{name:'Закрыть чат'}));
  expect(props.setShowChatPanel).toHaveBeenCalledWith(false);
});

test('чат удерживает фокус, закрывается по Escape и возвращает к кнопке без потери текста', () => {
  const send = jest.fn();
  function Example() {
    const [open, setOpen] = React.useState(false);
    const [text, setText] = React.useState('');
    return <>
      <button type="button" onClick={() => setOpen(true)}>Чат</button>
      <FloatingCompanyChatPanel showChatPanel={open} setShowChatPanel={setOpen}
        companyChatInput={text} setCompanyChatInput={setText} sendCompanyChatMessage={send}/>
    </>;
  }
  render(<React.StrictMode><Example/></React.StrictMode>);
  const trigger = screen.getByRole('button', {name:'Чат'});
  trigger.focus();
  fireEvent.click(trigger);
  const close = screen.getByRole('button', {name:'Закрыть чат'});
  const last = screen.getByRole('button', {name:'Отправить сообщение'});
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, {key:'Tab', shiftKey:true});
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, {key:'Tab'});
  expect(close).toHaveFocus();
  const field = screen.getByRole('textbox', {name:'Сообщение'});
  field.focus();
  fireEvent.change(field, {target:{value:'Черновик'}});
  fireEvent.keyDown(field, {key:'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  expect(screen.getByRole('textbox', {name:'Сообщение'})).toHaveValue('Черновик');
  fireEvent.click(screen.getByRole('button', {name:'Закрыть чат'}));
  expect(trigger).toHaveFocus();
  expect(send).not.toHaveBeenCalled();
});

test('у чата есть заголовок, читаемый с клавиатуры журнал и последние 20 сообщений', () => {
  const messages = Array.from({length:21}, (_,id) => ({id, author:'Мастер', text:'Запись ' + id}));
  renderPanel({companyMessages:messages});
  expect(screen.getByRole('dialog', {name:'Чат компании'})).toBeVisible();
  expect(screen.getByRole('log', {name:'История сообщений'})).toHaveAttribute('tabindex','0');
  expect(screen.queryByText('Запись 0')).toBeNull();
  expect(screen.getByText('Запись 1')).toBeVisible();
  expect(screen.getByText('Запись 20')).toBeVisible();
});
