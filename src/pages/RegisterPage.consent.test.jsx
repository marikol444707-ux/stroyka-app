import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import RegisterPage from './RegisterPage';

const colors = {
  bg: '#fff',
  text: '#111',
  textSec: '#333',
  textMuted: '#666',
  danger: '#b00',
  successLight: '#efe',
  successBorder: '#9c9',
  accent: '#f60',
  border: '#ccc',
};

const renderPage = (overrides = {}) => {
  const handleRegister = jest.fn();
  const setLoginError = jest.fn();
  render(
    <RegisterPage
      C={colors}
      ROLE_LABELS={{}}
      btnO={{}}
      card={{}}
      handleRegister={handleRegister}
      inp={{}}
      loginError=""
      regCode="INVITE"
      regEmail="person@example.test"
      regInviteInfo={null}
      regName="Иван"
      regPassword="short"
      regSupplierData={{}}
      setLoginError={setLoginError}
      setPage={jest.fn()}
      setRegCode={jest.fn()}
      setRegEmail={jest.fn()}
      setRegName={jest.fn()}
      setRegPassword={jest.fn()}
      setRegSupplierData={jest.fn()}
      {...overrides}
      handleRegister={overrides.handleRegister || handleRegister}
      setLoginError={overrides.setLoginError || setLoginError}
    />,
  );
  return { handleRegister: overrides.handleRegister || handleRegister, setLoginError: overrides.setLoginError || setLoginError };
};

test('registration consent starts unchecked and blocks a short password', () => {
  const { handleRegister, setLoginError } = renderPage();
  const checkbox = screen.getByRole('checkbox', { name: 'Согласие на обработку персональных данных' });
  expect(checkbox).not.toBeChecked();
  expect(screen.getByRole('link', { name: 'Согласия' })).toHaveAttribute('href', '/soglasie.html');
  expect(screen.getByRole('link', { name: 'Политика обработки персональных данных' })).toHaveAttribute('href', '/privacy.html');
  expect(screen.getByRole('link', { name: 'Условия использования' })).toHaveAttribute('href', '/terms.html');

  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).not.toHaveBeenCalled();
  expect(setLoginError).toHaveBeenCalledWith('Подтвердите согласие на обработку персональных данных.');

  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).not.toHaveBeenCalled();
  expect(setLoginError).toHaveBeenCalledWith('Пароль должен быть не короче 8 символов');
});

test('an employee invited by a company sees the operator notice instead of the platform consent', () => {
  const handleRegister = jest.fn();
  renderPage({
    handleRegister,
    regPassword: 'long-enough',
    regInviteInfo: { role: 'мастер', companyName: 'ООО Ромашка' },
  });
  expect(screen.queryByRole('checkbox', { name: 'Согласие на обработку персональных данных' })).not.toBeInTheDocument();
  expect(screen.getByText(/Оператор ваших данных/)).toBeInTheDocument();
  expect(screen.getAllByText('ООО Ромашка').length).toBeGreaterThan(0);
  expect(screen.getByText(/ИП Буцыкин Н\. С\./)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Политика обработки персональных данных' })).toHaveAttribute('href', '/privacy.html');
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).toHaveBeenCalledTimes(1);
});

test('registration proceeds only after consent and a password of 8 characters', () => {
  const handleRegister = jest.fn();
  renderPage({ handleRegister, regPassword: 'long-enough' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Согласие на обработку персональных данных' }));
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).toHaveBeenCalledTimes(1);
});
