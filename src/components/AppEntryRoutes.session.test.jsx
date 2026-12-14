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

test('unknown public address gets a 404 view without an authentication flash',()=>{
  const {initialGuestPage}=require('../utils/appRuntimeUtils');
  const previous=window.location.pathname;
  try {
    window.history.replaceState({},'','/unknown-public-test-path');
    const page=initialGuestPage();
    render(<AppEntryRoutes user={null} sessionChecked={false} page={page}/>);
    expect(screen.getByRole('heading')).toHaveTextContent('404');
    expect(screen.queryByText(/Проверяем вход/)).toBeNull();
  } finally { window.history.replaceState({},'',previous); }
});
