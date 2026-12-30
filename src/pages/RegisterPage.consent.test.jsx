import LoginPage from './LoginPage';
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
      inp={{}}
      loginError=""
      regCode="INVITE"
      regEmail="person@example.test"
      regInviteInfo={null}
      regName="Иван"
      regPassword="short"
      regSupplierData={{}}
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

const checkAllConsents = () => {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Согласие на обработку персональных данных' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Политика обработки персональных данных' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Условия использования' }));
};

test('registration consent starts unchecked and blocks a short password', () => {
  const { handleRegister, setLoginError } = renderPage();
  const consent = screen.getByRole('checkbox', { name: 'Согласие на обработку персональных данных' });
  const privacy = screen.getByRole('checkbox', { name: 'Политика обработки персональных данных' });
  const terms = screen.getByRole('checkbox', { name: 'Условия использования' });
  expect(consent).not.toBeChecked();
  expect(privacy).not.toBeChecked();
  expect(terms).not.toBeChecked();
  expect(screen.getByRole('link', { name: 'Согласия' })).toHaveAttribute('href', '/soglasie-erp.html');
  expect(screen.getByRole('link', { name: 'Политикой обработки персональных данных' })).toHaveAttribute('href', '/privacy.html');
  expect(screen.getByRole('link', { name: 'Условиями использования' })).toHaveAttribute('href', '/terms.html');
  expect(screen.getByRole('button', { name: 'Зарегистрироваться' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).not.toHaveBeenCalled();

  checkAllConsents();
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).not.toHaveBeenCalled();
  expect(setLoginError).toHaveBeenCalledWith('Пароль должен быть не короче 8 символов');
});

test('an employee invited by a company sees the operator notice and separate consent boxes', () => {
  const handleRegister = jest.fn();
  const setLoginError = jest.fn();
  renderPage({
    handleRegister,
    setLoginError,
    regPassword: 'long-enough',
    regInviteInfo: { role: 'мастер', companyName: 'ООО Ромашка' },
  });
  expect(screen.getByRole('checkbox', { name: 'Согласие на обработку персональных данных' })).not.toBeChecked();
  expect(screen.getByText(/Оператор ваших данных/)).toBeInTheDocument();
  expect(screen.getAllByText('ООО Ромашка').length).toBeGreaterThan(0);
  expect(screen.getByText(/ИП Буцыкин Н\. С\./)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Зарегистрироваться' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).not.toHaveBeenCalled();
  checkAllConsents();
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).toHaveBeenCalledTimes(1);
});

test('registration proceeds only after all consents and a password of 8 characters', () => {
  const handleRegister = jest.fn();
  renderPage({ handleRegister, regPassword: 'long-enough' });
  checkAllConsents();
  fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));
  expect(handleRegister).toHaveBeenCalledTimes(1);
  expect(handleRegister.mock.calls[0][0]).toMatchObject({
    consentAccepted: true,
    privacyAccepted: true,
    termsAccepted: true,
    consentVersion: 'soglasie-erp-v1-2026-12-27',
  });
});

test('supplier can register without an invitation after confirming details and all consents', () => {
  const {handleRegister} = renderPage({regCode:'',regPassword:'Example-only',
    regSupplierData:{companyName:'Тест', inn:'1234567890'}});
  fireEvent.click(screen.getByText('Я поставщик без приглашения'));
  expect(screen.queryByPlaceholderText('КОД ПРИГЛАШЕНИЯ')).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('Повторите пароль'),{target:{value:'Example-only'}});
  checkAllConsents();
  fireEvent.click(screen.getByText('Зарегистрироваться'));
  expect(handleRegister).toHaveBeenCalledWith(expect.objectContaining({supplierSignup:true,consentAccepted:true}));
});

test('the invitation entry also describes registration for suppliers', () => {
  const setPage = jest.fn();
  render(<LoginPage email="" password="" loginError="" setPage={setPage} setLoginError={jest.fn()} />);
  const entry = screen.getByRole('button', {name:'Вход по коду'});
  expect(entry).toHaveAccessibleDescription('или регистрация поставщика');
  fireEvent.click(entry);
  expect(setPage).toHaveBeenCalledWith('register');
});
