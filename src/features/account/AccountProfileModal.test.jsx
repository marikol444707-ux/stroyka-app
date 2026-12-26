import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AccountProfileModal from './AccountProfileModal';

const user = { id: 7, name: 'Иван Петров', email: 'ivan@example.test', role: 'прораб' };

beforeEach(() => {
  sessionStorage.clear();
  global.fetch = jest.fn();
  delete window.location;
  window.location = { reload: jest.fn() };
});

test('delete account asks for password, confirmation word and checkbox', async () => {
  const onDeleted = jest.fn();
  global.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true }),
  });
  render(<AccountProfileModal API="" user={user} open onClose={jest.fn()} onDeleted={onDeleted} />);
  fireEvent.click(screen.getByRole('button', { name: 'Удалить аккаунт' }));
  expect(screen.getByText(/152-ФЗ/)).toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Удалить аккаунт навсегда' });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'secret' } });
  fireEvent.change(screen.getByLabelText('Введите слово УДАЛИТЬ'), { target: { value: 'УДАЛИТЬ' } });
  fireEvent.click(screen.getByLabelText('Я понимаю, что вход будет закрыт, а данные профиля удалены.'));
  fireEvent.click(submit);
  await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
  expect(global.fetch).toHaveBeenCalledWith('/auth/delete-account', expect.objectContaining({ method: 'POST' }));
  expect(sessionStorage.getItem('accountDeletedNotice')).toBe('1');
  expect(window.location.reload).toHaveBeenCalledTimes(1);
});

test('wrong confirmation stays on the form and shows the server error', async () => {
  global.fetch.mockResolvedValue({
    ok: false,
    json: async () => ({ detail: 'Неверный пароль' }),
  });
  render(<AccountProfileModal API="" user={user} open onClose={jest.fn()} onDeleted={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Удалить аккаунт' }));
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'bad' } });
  fireEvent.change(screen.getByLabelText('Введите слово УДАЛИТЬ'), { target: { value: 'УДАЛИТЬ' } });
  fireEvent.click(screen.getByLabelText('Я понимаю, что вход будет закрыт, а данные профиля удалены.'));
  fireEvent.click(screen.getByRole('button', { name: 'Удалить аккаунт навсегда' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Неверный пароль');
});

test('system owner does not get the delete button', () => {
  render(
    <AccountProfileModal
      API=""
      user={{ ...user, role: 'system_owner' }}
      open
      onClose={jest.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Удалить аккаунт' })).not.toBeInTheDocument();
  expect(screen.getByText(/Владелец платформы не может удалить/)).toBeInTheDocument();
});
