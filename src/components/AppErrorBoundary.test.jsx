import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AppErrorBoundary from './AppErrorBoundary';

jest.mock('../api', () => ({
  API: '',
  sendClientError: jest.fn(),
}));

function BrokenScreen() {
  throw new Error('cabinet failed');
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

test('shows a friendly message and logs out instead of a blank page', async () => {
  const onLogout = jest.fn();
  render(
    <AppErrorBoundary onLogout={onLogout}>
      <BrokenScreen />
    </AppErrorBoundary>,
  );

  expect(screen.getByText('Не удалось открыть этот экран')).toBeInTheDocument();
  expect(screen.getByText(/В интерфейсе произошла ошибка/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  expect(onLogout).toHaveBeenCalledTimes(1);
});

test('logout without an app handler clears the session', async () => {
  localStorage.setItem('user', JSON.stringify({ role: 'стройконтроль' }));
  localStorage.setItem('authToken', 'secret');
  global.fetch = jest.fn(async () => ({ ok: true }));

  render(
    <AppErrorBoundary>
      <BrokenScreen />
    </AppErrorBoundary>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/logout', expect.objectContaining({ method: 'POST' })));
  expect(localStorage.getItem('user')).toBeNull();
  expect(localStorage.getItem('authToken')).toBeNull();
});
