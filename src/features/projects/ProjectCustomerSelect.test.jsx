import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import ProjectCustomerSelect from './ProjectCustomerSelect';

const originalFetch = global.fetch;
afterEach(() => {global.fetch = originalFetch;});
const context = (id = 2, role = 'директор') => ({
  mode: 'company', selectedCompanyId: id, selectedCompany: {companyId: id, role},
});
const response = rows => ({ok: true, json: async () => rows});
const client = {id: 11, companyId: 2, name: 'Школа', inn: '0000000000'};
const form = (companyContext, project = {}, onChange = jest.fn()) =>
  <ProjectCustomerSelect API="/api" companyContext={companyContext} project={project} onChange={onChange}/>;

test('direct project edit loads active customers only from the selected company and saves the exact id', async () => {
  global.fetch = jest.fn().mockResolvedValue(response([
    client, {...client, id: 12, name: 'Архивный', status: 'Архив'},
    {...client, id: 13, companyId: 3}, {...client, id: 14, companyId: null},
  ]));
  const change = jest.fn();
  render(form(context(), {companyId: 2, name: 'Лицей'}, change));
  expect(await screen.findByText('Школа · ИНН 0000000000')).toBeInTheDocument();
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(fetch).toHaveBeenCalledWith('/api/clients', expect.objectContaining({
    headers: {'X-Company-Mode': 'company', 'X-Company-Id': '2'},
  }));
  fireEvent.change(screen.getByLabelText('Заказчик объекта'), {target: {value: '11'}});
  expect(change).toHaveBeenCalledWith({companyId: 2, name: 'Лицей', clientId: 11, client: 'Школа'});
});

test('a delayed result cannot replace the deputy’s new company directory', async () => {
  let finish;
  global.fetch = jest.fn().mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
    .mockResolvedValueOnce(response([{id: 20, companyId: 3, name: 'Новый'}]));
  const {rerender} = render(form(context()));
  rerender(form(context(3, 'зам_директора')));
  expect(await screen.findByText('Новый')).toBeInTheDocument();
  await act(async () => finish(response([client])));
  expect(screen.queryByText(/Школа/)).toBeNull();
  expect(screen.getByText('Новый')).toBeInTheDocument();
});

test('no fetch for another project company, combined view, read-only mode or foreman', () => {
  global.fetch = jest.fn();
  const {rerender} = render(form(context(), {companyId: 3}));
  rerender(form({...context(), mode: 'all_companies'}));
  rerender(form({...context(), selectedCompany: {...context().selectedCompany, readOnly: true}}));
  rerender(form(context(2, 'прораб')));
  expect(fetch).not.toHaveBeenCalled();
});

test('retry after a failed read preserves the current customer until explicitly cleared', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ok: false}).mockResolvedValueOnce(response([client]));
  const change = jest.fn();
  render(form(context(), {clientId: 11, client: 'Школа'}, change));
  fireEvent.click(await screen.findByText('Повторить'));
  await screen.findByText(/Школа/);
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('combobox'), {target: {value: ''}});
  expect(change).toHaveBeenCalledWith({clientId: null, client: ''});
});
