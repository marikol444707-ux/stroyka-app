import { fireEvent, render, screen, within } from '@testing-library/react';
import { ROLES } from '../../constants/roles';
import ClientAccountCabinet from './ClientAccountCabinet';

const originalFetch = global.fetch;
const invoice = {
  companyId: 10, companyName: 'Альфа', documentType: 'invoice',
  documentTypeLabel: 'Счет', amount: 100.25, status: 'issued', statusLabel: 'Выставлен',
};
const rows = [
  ...Array.from({length: 8}, (_, i) => ({...invoice, id: i+1, number: 'INV-'+(i+1)})),
  {...invoice, id: 9, companyId: 12, documentType: 'act', documentTypeLabel: 'Акт', number: 'ACT-9'},
  {...invoice, id: 10, companyId: null, companyName: '', amount: 0, number: 'GROUP-10'},
];

function openCabinet(role, documents = rows) {
  global.fetch = jest.fn(async url => ({
    ok: true,
    json: async () => url === '/account/dashboard'
      ? {account: {id: 2, name: 'Группа'}, billingDocuments: documents,
         usage: {billingDocuments: documents.length}, users: [], companies: []}
      : {readOnly: true, items: []},
  }));
  render(<ClientAccountCabinet user={{role, id: 7}} API="" C={{}} card={{}} btnG={{}}
    setUser={jest.fn()} handleLogout={jest.fn()} />);
  return screen.findByRole('region', {name: 'Документы подписки'});
}

afterEach(() => { global.fetch = originalFetch; });

test.each(['account_admin', 'account_owner'])('%s видит документы сервиса без операций по объектам', async role => {
  const panel = within(await openCabinet(role));
  expect(ROLES[role]).toEqual(['account_view']);
  expect(panel.getByText(/расходы по объектам/i)).toBeInTheDocument();
  expect(panel.queryByText(/ACT-9/)).toBeNull();
  fireEvent.click(panel.getByRole('button', {name: /Показать ещё/}));
  expect(panel.getByText(/ACT-9/)).toBeInTheDocument();
  expect(panel.getByText(/GROUP-10/)).toBeInTheDocument();
  expect(panel.getByText(/0,00 ₽/)).toBeInTheDocument();
  expect(panel.queryByRole('button', {name: /оплатить|провести|списать/i})).toBeNull();
  expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/account/dashboard', '/account/client-contracts']);
  expect(global.fetch.mock.calls.every(([,init]) => !init?.method || init.method === 'GET')).toBe(true);
});

test('одноимённые организации и документы всей группы разделены, тип применяется внутри выбора', async () => {
  const panel = within(await openCabinet('account_admin'));
  const owner = panel.getByRole('combobox', {name: 'Компания'});
  const type = panel.getByRole('combobox', {name: 'Вид документа'});
  expect(within(owner).getAllByRole('option', {name: /Альфа/})).toHaveLength(2);
  fireEvent.change(owner, {target: {value: '12'}});
  expect(panel.getByText(/ACT-9/)).toBeInTheDocument();
  expect(panel.queryByText(/INV-1/)).toBeNull();
  fireEvent.change(type, {target: {value: 'invoice'}});
  expect(panel.getByText(/Нет документов по выбранным условиям/)).toBeInTheDocument();
  fireEvent.change(owner, {target: {value: 'group'}});
  expect(panel.getByText(/GROUP-10/)).toBeInTheDocument();
  expect(panel.queryByText(/ACT-9/)).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('при 50 документах видна граница выборки, сумма без значения не превращается в ноль', async () => {
  const panel = within(await openCabinet('account_owner', Array.from({length: 50}, (_, id) =>
    ({...invoice, id, number: 'DOC-'+id, amount: null}))));
  expect(panel.getByText(/последние 50/i)).toBeInTheDocument();
  expect(panel.queryByText(/0,00 ₽/)).toBeNull();
});

test('если компания исчезла после обновления, фильтр остаётся видимым до явного сброса', async () => {
  const panel = within(await openCabinet('account_admin'));
  const select = panel.getByRole('combobox', {name: 'Компания'});
  fireEvent.change(select, {target: {value: '12'}});
  global.fetch.mockResolvedValueOnce({ok: true, json: async () => ({
    account: {id: 2}, billingDocuments: [rows[0]],
  })});
  fireEvent.click(screen.getByRole('button', {name: 'Обновить'}));
  expect(await panel.findByText('Нет в новом списке')).toBeInTheDocument();
  expect(panel.queryByText(/INV-1/)).toBeNull();
  fireEvent.change(select, {target: {value: ''}});
  expect(panel.getByText(/INV-1/)).toBeInTheDocument();
});
