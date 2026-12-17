import {fireEvent, render, screen} from '@testing-library/react';

import LoginPage from './LoginPage';
import {initialGuestPage} from '../utils/appRuntimeUtils';

const props = {
  email: 'anna@client.test',
  setEmail: jest.fn(),
  password: '',
  setPassword: jest.fn(),
  handleLogin: jest.fn(),
  loginError: '',
  setLoginError: jest.fn(),
  setPage: jest.fn(),
};

describe('LoginPage password reset link', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    window.history.pushState({}, '', '/');
  });

  test('opens the new-password step and removes the token from the address bar', () => {
    window.history.pushState({}, '', '/?passwordReset=abc123token&email=anna%40client.test');
    expect(initialGuestPage()).toBe('login');
    render(<LoginPage {...props} />);
    expect(screen.getByText(/Ссылка подтверждена/)).toBeInTheDocument();
    expect(screen.getByText(/Задайте новый пароль/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('abc123token')).not.toBeInTheDocument();
    expect(screen.queryByText('abc123token')).not.toBeInTheDocument();
    expect(window.location.search).not.toContain('passwordReset');
    expect(window.location.search).not.toContain('abc123token');
    expect(props.setEmail).toHaveBeenCalledWith('anna@client.test');
  });

  test('manual recovery still asks for a 6-digit code', async () => {
    window.history.pushState({}, '', '/');
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({message: 'Код сгенерирован', emailSent: false}),
    }));
    render(<LoginPage {...props} email="anna@client.test" />);
    fireEvent.click(screen.getByRole('button', {name: 'Забыли пароль?'}));
    expect(screen.getByText(/мы создадим код восстановления/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Получить код'}));
    expect(await screen.findByText(/6-значный код/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('123456')).toBeInTheDocument();
  });
});

test('login clips decorative layers inside the screen and still opens invitation entry', () => {
  const setPage = jest.fn();
  const {container} = render(<LoginPage {...props} setPage={setPage} />);
  expect(container.querySelector('.auth-screen')).toHaveStyle({position: 'relative', overflow: 'clip'});
  fireEvent.click(screen.getByRole('button', {name: 'Вход по коду'}));
  expect(setPage).toHaveBeenCalledWith('register');
});
