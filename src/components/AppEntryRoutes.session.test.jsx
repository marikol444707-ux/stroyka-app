import {render, screen} from '@testing-library/react';
import AppEntryRoutes from './AppEntryRoutes';

test('the login button stays available while a saved session is checked', () => {
  const handleLogin = jest.fn(async () => null);
  render(<AppEntryRoutes user={null} sessionChecked={false} page="login" state={{email: 'a@example.test', password: 'secret', loginError: ''}} actions={{handleLogin, setEmail: jest.fn(), setPassword: jest.fn(), setLoginError: jest.fn(), setPage: jest.fn()}} />);
  expect(screen.getByText('Войти в систему')).toBeTruthy();
});

test('a rejected cookie session shows the login form', () => {
  render(<AppEntryRoutes user={null} sessionChecked page="login" state={{loginError: ''}} actions={{}} />);
  expect(screen.getByText('Войти в систему')).toBeTruthy();
});
