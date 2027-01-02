import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SupplyPage from './SupplyPage';

// Keep the actual page, navigation, role-specific destinations and request
// filtering. Leaf panels stand in for their separately tested business forms.
jest.mock('./SupplyRequestsList', () => ({ list }) => <div data-testid="request-list">{list.map(row => <p key={row.id}>{row.materialName}</p>)}</div>);
jest.mock('./SupplyRequestForm', () => () => <div data-testid="request-form">Форма заявки</div>);
jest.mock('./SupplySuppliersPanel', () => () => <div data-testid="supplier-list">Карточки поставщиков</div>);
jest.mock('./SupplyCatalogPanel', () => () => <div data-testid="catalog-list">Каталог товаров</div>);
jest.mock('./SupplySupplierInvoicesPanel', () => ({canPay}) => <div data-testid="invoice-list" data-can-pay={String(canPay)}>Реестр счетов</div>);
jest.mock('./SupplyDeliveriesPanel', () => () => <div data-testid="delivery-list">Реестр поставок</div>);
jest.mock('../features/supply/SupplyClaims', () => () => null);
jest.mock('../features/participant-support/MyParticipantTickets', () => () => null);

const rows = [
  { id: 1, materialName: 'Тестовая новая', project: 'Объект А', status: 'Новая', requestedById: 5 },
  { id: 2, materialName: 'Тестовая подтверждена', project: 'Объект А', status: 'Подтверждена прорабом', requestedById: 8 },
  { id: 3, materialName: 'Тестовая утверждена', project: 'Объект А', status: 'Утверждена', requestedById: 5 },
];

function Harness({ role, initialTab, onSelect = () => {} }) {
  const [tab, setTab] = React.useState(initialTab);
  const [showSupplyForm, setShowSupplyForm] = React.useState(false);
  return <SupplyPage C={{}} user={{ id: 5, name: 'Тестовый пользователь', role }}
    companyContext={{ mode: 'company', selectedCompanyId: 1, selectedCompany: { role } }}
    isLeadership={['директор', 'зам_директора'].includes(role)}
    isFinanceRole={['директор', 'зам_директора', 'бухгалтер'].includes(role)}
    supplyTab={tab} setSupplyTab={value => { onSelect(value); setTab(value); }}
    showSupplyForm={showSupplyForm} setShowSupplyForm={setShowSupplyForm}
    setShowForm={() => {}} supplyRequests={rows} matchSearch={() => true}
    listSearch="" setListSearch={() => {}} supplierCatalog={[]} suppliers={[]} projects={[]} />;
}
const nav = () => within(screen.getByRole('navigation', { name: 'Разделы снабжения' }));
const queue = () => within(screen.getByRole('group', { name: 'Очереди заявок' }));
const partners = () => within(screen.getByRole('group', { name: 'Реестр и каталоги' }));

test('director starts at existing queue, switches the same list to all requests and opens the connected form', () => {
  const select = jest.fn();
  render(<Harness role="директор" initialTab="inbox" onSelect={select}/>);
  expect(nav().getAllByRole('button').map(button => button.textContent)).toEqual(['Заявки', 'Поставщики', 'Поставки', 'Счета']);
  expect(nav().getByRole('button', {name: 'Заявки'})).toHaveAttribute('aria-pressed', 'true');
  expect(queue().getByRole('button', {name: /На утверждение/})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('request-list')).toHaveTextContent('Тестовая подтверждена');
  expect(screen.queryByText('Тестовая утверждена')).not.toBeInTheDocument();

  fireEvent.click(queue().getByRole('button', {name: /Все заявки/}));
  expect(select).toHaveBeenLastCalledWith('all');
  expect(screen.getByText('Тестовая утверждена')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Новая заявка'}));
  expect(screen.getByTestId('request-form')).toBeInTheDocument();
  fireEvent.click(nav().getByRole('button', {name: 'Заявки'}));
  expect(screen.getByTestId('request-form')).toBeInTheDocument();
  expect(select).toHaveBeenCalledTimes(1);

  fireEvent.click(nav().getByRole('button', {name: 'Поставщики'}));
  expect(select).toHaveBeenLastCalledWith('suppliers');
  expect(screen.getByTestId('supplier-list')).toBeInTheDocument();
  expect(screen.queryByTestId('request-list')).not.toBeInTheDocument();
  expect(screen.queryByTestId('request-form')).not.toBeInTheDocument();
  fireEvent.click(partners().getByRole('button', {name: /Каталоги/}));
  expect(select).toHaveBeenLastCalledWith('catalog');
  expect(screen.getByTestId('catalog-list')).toBeInTheDocument();
  expect(screen.queryByTestId('supplier-list')).not.toBeInTheDocument();
  fireEvent.click(partners().getByRole('button', {name: 'Реестр поставщиков'}));
  expect(screen.getByTestId('supplier-list')).toBeInTheDocument();

  fireEvent.click(nav().getByRole('button', {name: 'Поставки'}));
  expect(select).toHaveBeenLastCalledWith('deliveries');
  expect(screen.getByTestId('delivery-list')).toBeInTheDocument();
  fireEvent.click(nav().getByRole('button', {name: 'Счета'}));
  expect(select).toHaveBeenLastCalledWith('invoices');
  expect(screen.getByTestId('invoice-list')).toBeInTheDocument();
  fireEvent.click(nav().getByRole('button', {name: 'Заявки'}));
  expect(select).toHaveBeenLastCalledWith('inbox');
  expect(screen.queryByTestId('request-form')).not.toBeInTheDocument();
});

test.each([
  ['inbox', 'Заявки', 'request-list'],
  ['all', 'Заявки', 'request-list'],
  ['suppliers', 'Поставщики', 'supplier-list'],
  ['catalog', 'Поставщики', 'catalog-list'],
  ['deliveries', 'Поставки', 'delivery-list'],
  ['invoices', 'Счета', 'invoice-list'],
])('old destination %s still opens its panel on direct navigation', (initialTab, label, panel) => {
  const select = jest.fn();
  render(<Harness role="директор" initialTab={initialTab} onSelect={select}/>);
  expect(nav().getByRole('button', {name: label})).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId(panel)).toBeInTheDocument();
  expect(select).not.toHaveBeenCalled();
  if (initialTab === 'catalog') expect(partners().getByRole('button', {name: /Каталоги/})).toHaveAttribute('aria-pressed', 'true');
});

test.each([
  ['зам_директора', ['Заявки','Поставщики','Поставки','Счета']],
  ['снабженец', ['Заявки','Поставщики','Поставки','Счета']],
  ['бухгалтер', ['Заявки','Поставщики','Поставки','Счета']],
  ['прораб', ['Заявки','Поставщики','Поставки']],
  ['главный_инженер', ['Заявки','Поставки']],
  ['кладовщик', ['Заявки','Поставщики','Поставки']],
  ['мастер', ['📋 Мои заявки']],
  ['бригадир', ['📋 Мои заявки']],
  ['субподрядчик', ['📋 Мои заявки']],
])('%s keeps the original available working sections', (role, expected) => {
  render(<Harness role={role}/>);
  expect(nav().getAllByRole('button').map(button => button.textContent)).toEqual(expected);
  if (role === 'кладовщик') {
    fireEvent.click(nav().getByRole('button', {name:'Поставщики'}));
    expect(screen.getByTestId('supplier-list')).toBeInTheDocument();
    expect(screen.queryByRole('button', {name:/Каталоги/})).not.toBeInTheDocument();
  }
  if (role === 'бухгалтер') {
    expect(screen.getByTestId('invoice-list')).toBeInTheDocument();
    expect(screen.queryByRole('button', {name:'Новая заявка'})).not.toBeInTheDocument();
  }
  if (role === 'мастер') {
    expect(screen.getByText('Тестовая новая')).toBeInTheDocument();
    expect(screen.queryByText('Тестовая подтверждена')).not.toBeInTheDocument();
  }
});

test('supply specialist reload opens all requests instead of an empty approved queue', () => {
  render(<Harness role="снабженец" initialTab="inbox"/>);
  expect(queue().getByRole('button', {name:/Все/})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByText('Тестовая новая')).toBeInTheDocument();
  expect(screen.getByText('Тестовая утверждена')).toBeInTheDocument();
});

test('existing approved destination and source list still work for the supply specialist', () => {
  render(<Harness role="снабженец" initialTab="approved"/>);
  expect(queue().getByRole('button', {name:/Утверждённые/})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByText('Тестовая утверждена')).toBeInTheDocument();
  expect(screen.queryByText('Тестовая новая')).not.toBeInTheDocument();
  fireEvent.click(queue().getByRole('button', {name:'📋 Все'}));
  expect(screen.getByText('Тестовая новая')).toBeInTheDocument();
});

test.each([
  ['all', 'Заявки', 'request-list'],
  ['catalog', 'Поставщики', 'catalog-list'],
  ['deliveries', 'Поставки', 'delivery-list'],
  ['invoices', 'Счета', 'invoice-list'],
])('the supply specialist first-screen destination %s opens the real existing tab without a finance grant', (initialTab,label,panel) => {
  const select = jest.fn();
  render(<Harness role="снабженец" initialTab={initialTab} onSelect={select}/>);
  expect(nav().getByRole('button',{name:label})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByTestId(panel)).toBeInTheDocument();
  expect(select).not.toHaveBeenCalled();
  if (initialTab === 'invoices') expect(screen.getByTestId(panel)).toHaveAttribute('data-can-pay','false');
});
