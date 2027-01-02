import {fireEvent, render, screen} from '@testing-library/react';
import CompanyChatPage from '../../components/CompanyChatPage';
import WorkerProjectChat from './WorkerProjectChat';

const projects = [
  {id: 4, companyId: 2, name: 'Север'},
  {id: 5, companyId: 2, name: 'Юг'},
  {id: 6, companyId: 3, name: 'Чужой'},
];
const originalFetch = global.fetch;

afterEach(() => { global.fetch = originalFetch; });

test.each(['мастер', 'бригадир', 'субподрядчик'])('%s различает объект и общий чат при вводе и смене объекта', async role => {
  const send = jest.fn();
  const user = {id: 1, role};
  global.fetch = jest.fn(async url => ({ok: true, json: async () => [{id: 1, text: decodeURIComponent(url).endsWith('Юг') ? 'Вторая лента' : 'Первая лента'}]}));
  render(<>
    <WorkerProjectChat API="/api" user={user} C={{}} companyId={2} projects={projects} />
    <CompanyChatPage user={user} C={{}} companyMessages={[]} companyChatMessage="Общий черновик" setCompanyChatMessage={jest.fn()} sendCompanyChatMessage={send} />
  </>);

  expect(await screen.findByText('Первая лента')).toBeVisible();
  const input = screen.getByRole('textbox', {name: 'Чат объекта «Север»'});
  expect(screen.getByText('Чат объекта «Север»')).toBeVisible();
  expect(screen.getByRole('button', {name: 'Отправить в чат объекта «Север»'})).toBeVisible();
  expect(screen.getByText('Общий чат компании')).toBeVisible();
  expect(screen.getByRole('button', {name: 'Отправить в общий чат компании'})).toBeVisible();
  expect(screen.queryByRole('option', {name: 'Чужой'})).not.toBeInTheDocument();

  fireEvent.change(input, {target: {value: 'Только для Севера'}});
  fireEvent.change(screen.getByRole('combobox', {name: 'Чат объекта'}), {target: {value: '5'}});
  expect(await screen.findByText('Вторая лента')).toBeVisible();
  expect(screen.getByRole('textbox', {name: 'Чат объекта «Юг»'})).toHaveValue('');
  expect(screen.getByRole('button', {name: 'Отправить в чат объекта «Юг»'})).toBeVisible();
  expect(screen.queryByText('Чат объекта «Север»')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', {name: 'Общий чат компании'})).toHaveValue('Общий черновик');
  expect(send).not.toHaveBeenCalled();
  expect(global.fetch.mock.calls.map(([, options]) => options?.method || 'GET')).toEqual(['GET','GET']);
});

test('в отдельном общем чате директора прежняя кнопка без повторного заголовка', () => {
  render(<CompanyChatPage user={{role:'директор'}} C={{}} companyMessages={[]} />);
  expect(screen.getByRole('button', {name: 'Отправить сообщение'})).toBeVisible();
  expect(screen.queryByText('Общий чат компании')).not.toBeInTheDocument();
});
