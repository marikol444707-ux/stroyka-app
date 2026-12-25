import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AppRoleCabinetRoutes from '../../components/AppRoleCabinetRoutes';
import AppSidebar from '../../components/AppSidebar';
import MasterCabinetPage from '../../components/MasterCabinetPage';
import { buildAppMenuItems } from '../../components/AppMenuItems';
import { COMPANY_USER_ROLES, ROLE_LABELS, ROLES } from '../../constants/roles';

const CABINET_ROLES = new Set(['технадзор', 'стройконтроль', 'заказчик']);
const FIELD_ROLES = new Set(['мастер', 'субподрядчик', 'бригадир']);
const fieldTheme = {
  bg: '#f9fafb', text: '#111', textSec: '#666', border: '#ddd', bgGray: '#eee',
  accent: '#f97316', accentLight: '#fff7ed', textMuted: '#999', danger: '#ef4444',
  success: '#10b981', successLight: '#ecfdf5', successBorder: '#a7f3d0',
  warning: '#d97706', warningLight: '#fffbeb', warningBorder: '#fde68a',
  info: '#2563eb', infoLight: '#eff6ff', infoBorder: '#bfdbfe',
};

function renderRole(role, logout) {
  const user = { id: 4, name: 'Проверка', role };
  if (CABINET_ROLES.has(role)) {
    render(
      <AppRoleCabinetRoutes
        user={user}
        ui={{ C: fieldTheme, card: {}, btnG: {}, btnB: {}, btnO: {}, btnGr: {}, btnR: {}, inp: {} }}
        state={{}}
        data={{
          projects: [],
          workJournal: [],
          checklists: [],
          prescriptionsList: [],
          supervisorActs: [],
          materialInspections: [],
          hiddenActs: [],
          projectDocuments: [],
        }}
        actions={{ handleLogout: logout, refreshData: jest.fn() }}
        selectors={{}}
        builders={{}}
      />,
    );
    return;
  }
  if (FIELD_ROLES.has(role)) {
    render(
      <MasterCabinetPage
        API="/api"
        activePage="works"
        C={fieldTheme}
        ROLE_LABELS={ROLE_LABELS}
        user={user}
        handleLogout={logout}
        piecework={[]}
        projects={[]}
        materialTransfers={[]}
        pricelistItems={[]}
        rooms={[]}
        tools={[]}
        estimatesList={[]}
        interimActs={[]}
        workJournal={[]}
        notifications={[]}
        supplyRequests={[]}
        ownExpenses={[]}
        brigadeContracts={[]}
        contracts={[]}
      />,
    );
    return;
  }
  const items = buildAppMenuItems().filter((item) => (ROLES[role] || []).includes(item.id));
  render(
    <AppSidebar
      user={user}
      roleLabels={ROLE_LABELS}
      menuItems={items}
      handleLogout={logout}
      activePage={items[0]?.id}
    />,
  );
}

test.each(COMPANY_USER_ROLES)('%s sees a menu and a logout button', async (role) => {
  const logout = jest.fn();
  renderRole(role, logout);
  const menu = await screen.findByRole('navigation', { name: 'Меню' });
  expect(menu.querySelectorAll('button').length).toBeGreaterThan(0);
  if (role === 'стройконтроль') {
    expect(screen.getByRole('button', { name: 'Работы и акты' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Предписания' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Документы' })).toBeInTheDocument();
  }
  if (role === 'заказчик') {
    expect(screen.getByRole('button', { name: 'Объект' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Документы' })).toBeInTheDocument();
  }
  if (role === 'менеджер_crm') {
    expect(screen.getByRole('button', { name: 'CRM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сайт' })).toBeInTheDocument();
  }
  if (role === 'главный_инженер') {
    expect(screen.getByRole('button', { name: 'Снабжение' })).toBeInTheDocument();
  }
  if (role === 'прораб') {
    expect(screen.getByRole('button', { name: 'Склад' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Пользователи' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Бухгалтерия' })).not.toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  expect(logout).toHaveBeenCalled();
});

test('director and deputy menus use the same short groups without new pages', () => {
  ['директор', 'зам_директора'].forEach(role => {
    const logout = jest.fn();
    renderRole(role, logout);
    const menu = screen.getAllByRole('navigation', { name: 'Меню' }).at(-1);
    ['Работа', 'Снабжение и склад', 'Контроль', 'Деньги', 'Люди', 'Продажи', 'Настройки компании'].forEach(label => {
      expect(menu).toHaveTextContent(label);
    });
    expect(within(menu).getAllByRole('button', { name: 'Люди' })).toHaveLength(1);
    expect(within(menu).getAllByRole('button', { name: 'Контроль' })).toHaveLength(1);
    expect(within(menu).getAllByRole('button', { name: 'Настройки компании' })).toHaveLength(1);
    ['Аналитика','Бухгалтерия','Журнал'].forEach(label => expect(within(menu).queryByRole('button',{name:label})).not.toBeInTheDocument());
    expect(within(menu).queryByRole('button', { name: 'Пользователи' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('button', { name: 'Персонал' })).not.toBeInTheDocument();
    expect(menu.textContent).not.toContain('Погода');
    cleanup();
  });
});

test('first login keeps passport and tax fields and requires only name and phone', () => {
  render(
    <MasterCabinetPage
      API="/api"
      activePage="works"
      C={fieldTheme}
      ROLE_LABELS={ROLE_LABELS}
      user={{ id: 4, name: 'Проверка', role: 'мастер' }}
      showProfileForm
      profileData={{ fullName: '', phone: '', inn: '', passport: '', bankAccount: '', contractType: 'ГПХ', ogrnip: '', specialization: '' }}
      setProfileData={jest.fn()}
      saveProfile={jest.fn()}
      setConsentChecked={jest.fn()}
      consentChecked={false}
      setShowProfileForm={jest.fn()}
      showPreview={jest.fn()}
      doPrint={jest.fn()}
      piecework={[]}
      projects={[]}
      materialTransfers={[]}
      pricelistItems={[]}
      rooms={[]}
      tools={[]}
      estimatesList={[]}
      interimActs={[]}
      workJournal={[]}
      notifications={[]}
      supplyRequests={[]}
      ownExpenses={[]}
      brigadeContracts={[]}
      contracts={[]}
    />,
  );
  expect(screen.getByText(/Оператор персональных данных/)).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText('ФИО *')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('Телефон *')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('ИНН')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('Паспорт серия и номер')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('Номер счёта')).toBeInTheDocument();
  expect(screen.queryByPlaceholderText('ИНН *')).not.toBeInTheDocument();
});
