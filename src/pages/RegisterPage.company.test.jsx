import { render, screen } from '@testing-library/react';
import RegisterPage from './RegisterPage';

const colors = {
  bg: '#fff', text: '#111', textSec: '#333', textMuted: '#666', danger: '#b00',
  successLight: '#efe', successBorder: '#9c9', accent: '#f60', border: '#ccc',
};

const renderPage = (regInviteInfo, loginError = '') => render(
  <RegisterPage
    C={colors}
    ROLE_LABELS={{ мастер: 'Мастер', поставщик: 'Поставщик' }}
    btnO={{}}
    card={{}}
    handleRegister={jest.fn()}
    inp={{}}
    loginError={loginError}
    regCode="INVITE"
    regEmail="person@example.test"
    regInviteInfo={regInviteInfo}
    regName="Иван"
    regPassword="long-enough"
    regSupplierData={{}}
    setLoginError={jest.fn()}
    setPage={jest.fn()}
    setRegCode={jest.fn()}
    setRegEmail={jest.fn()}
    setRegName={jest.fn()}
    setRegPassword={jest.fn()}
    setRegSupplierData={jest.fn()}
  />,
);

test('registration company field shows the invitation company, not the invited person', () => {
  renderPage({
    role: 'мастер',
    presetName: 'Иван Мастеров',
    presetCategory: 'client_user',
    companyName: 'Учебная компания 01',
  });
  expect(screen.getAllByText('Учебная компания 01').length).toBeGreaterThan(0);
  expect(screen.queryByText('Иван Мастеров')).not.toBeInTheDocument();
});

test('supplier registration still shows the supplier name from the invitation', () => {
  renderPage({
    role: 'поставщик',
    presetName: 'ООО Поставщик',
    companyName: 'Учебная компания 01',
  });
  expect(screen.getByText('ООО Поставщик')).toBeInTheDocument();
});

test.each(['Приглашение отозвано', 'Срок действия ссылки истёк', 'Код уже использован'])(
  'shows the public rejection reason before submission — %s', error => {
    renderPage({valid: false, error});
    expect(screen.getByRole('alert')).toHaveTextContent(error);
    expect(screen.getByRole('button', {name: 'Зарегистрироваться'})).toBeDisabled();
    expect(screen.queryByText(/Приглашение действительно/)).not.toBeInTheDocument();
  });

test('prevents submission while checking a different invitation', () => {
  renderPage({checking: true});
  expect(screen.getByRole('button', {name: /Проверяем приглашение/})).toBeDisabled();
});

test('supplier invitation explains the exact organisation without disclosing stored identifiers', () => {
  renderPage({role:'поставщик', presetName:'ООО Поставщик'}, 'Реквизиты не совпадают с приглашённым поставщиком');
  expect(screen.getByPlaceholderText('ИНН')).toHaveAccessibleDescription(/именно той организации/);
  expect(screen.getByPlaceholderText('ОГРН/ОГРНИП')).toHaveAccessibleDescription(/именно той организации/);
  expect(screen.getByRole('alert')).toHaveTextContent(/Сверьте ИНН и ОГРН\/ОГРНИП/);
  expect(screen.getByRole('alert')).toHaveTextContent(/попросите отправителя проверить карточку/);
});
test('employee registration does not get supplier requisites instructions', () => {
  renderPage({role:'мастер'}, 'Реквизиты не совпадают с приглашённым поставщиком');
  expect(screen.getByRole('alert')).not.toHaveTextContent(/Сверьте ИНН/);
  expect(screen.queryByText(/именно той организации/)).not.toBeInTheDocument();
});
