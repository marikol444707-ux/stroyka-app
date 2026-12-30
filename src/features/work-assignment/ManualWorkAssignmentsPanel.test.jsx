import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import ManualWorkAssignmentsPanel, {remainingManualVolume} from './ManualWorkAssignmentsPanel';
import {sendWorkBatch, clearWorkBatch} from '../work-material-accounting/workCommands';

jest.mock('../work-material-accounting/workCommands', () => ({
  sendWorkBatch: jest.fn(), clearWorkBatch: jest.fn(), workBatchScope: (context, user) => ({companyId: context.selectedCompanyId, userId: user.id}),
}));
const item = {contractItemId: 14, contractId: 7, companyId: 3, projectId: 9, name: 'Уборка', unit: 'ч', quantity: 10, confirmedQuantity: 2, priceBrigade: 350, workPackage: 'Основная'};
const user = {id: 5, name: 'Мастер'};
const journal = [{contractItemId: 14, companyId: 3, projectId: 9, masterId: 5, quantity: 3, status: 'На проверке'},
  {contractItemId: 14, companyId: 4, projectId: 9, masterId: 5, quantity: 20, status: 'На проверке'},
  {contractItemId: 14, companyId: 3, projectId: 9, masterId: 5, quantity: 2, status: 'Отклонено'}];
const props = {items: [item], project: {id: 9, name: 'Объект'}, rooms: [{id: 21, companyId: 3, projectId: 9, name: 'Кабинет 1'}],
  journal, user, companyContext: {selectedCompanyId: 3}, API: '/api', C: {}, today: '2026-12-29', materialV2: true, refreshData: jest.fn(),
  getWorkMaterialRows: () => [], prepareWorkMaterialGroups: (_project, groups) => groups};
beforeEach(() => { jest.clearAllMocks(); sendWorkBatch.mockResolvedValue({next: 1}); });
function open() { fireEvent.click(screen.getByRole('button', {name: 'Сделано'})); }
function fill() {
  fireEvent.change(screen.getByLabelText('Объём (ч)'), {target: {value: '4'}});
  fireEvent.change(screen.getByLabelText('Помещение'), {target: {value: '21'}});
}
test('only exact assignment journal rows reserve volume', () => {
  expect(remainingManualVolume(item, journal, 5)).toEqual({confirmed: 2, outstanding: 3, available: 5});
});
test('fractional remainder stays submittable after confirmed tenths', () => {
  const fractional = {...item, quantity: 0.3, confirmedQuantity: 0.1};
  const confirmed = [{contractItemId: 14, companyId: 3, projectId: 9, masterId: 5, quantity: 0.1, status: 'Подтверждено'}];
  expect(remainingManualVolume(fractional, confirmed, 5)).toEqual({confirmed: 0.1, outstanding: 0, available: 0.2});
  expect(0.3 - 0.1).not.toBe(0.2);
});
test('shows own assigned rate, off-estimate label and blocks incomplete input', () => {
  render(<ManualWorkAssignmentsPanel {...props}/>);
  expect(screen.getByText('Мои работы вне сметы (1)')).toBeInTheDocument();
  expect(screen.getByText(/вне сметы · договор №7/)).toBeInTheDocument();
  expect(screen.getByText(/Доступно: 5 ч · 350 ₽/)).toBeInTheDocument();
  open();
  expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Объём (ч)'), {target: {value: '6'}});
  expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeDisabled();
});
test('zero material remainder does not block submission', async () => {
  render(<ManualWorkAssignmentsPanel {...props}/>);
  open(); fill();
  expect(screen.getByText(/Нет доступного остатка материалов. Работу можно сдать без расхода./)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
  await waitFor(() => expect(sendWorkBatch).toHaveBeenCalledTimes(1));
  const call = sendWorkBatch.mock.calls[0][0];
  expect(call.scope).toEqual({companyId: 3, userId: 5});
  expect(call.commands[0]).toMatchObject({path: '/work-journal', method: 'POST', payload: {contractItemId: 14, projectId: 9,
    masterId: 5, quantity: 4, roomId: 21, estimateId: null, estimateItemKey: '', materialsUsed: []}});
  expect(call.commands[0].payload).not.toHaveProperty('customerPricePerUnit');
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Работа отправлена на проверку'));
  expect(props.refreshData).toHaveBeenCalled();
  expect(clearWorkBatch).toHaveBeenCalledWith({companyId: 3, userId: 5});
});
test('selected materials are prepared and sent with the journal row', async () => {
  const prepare = jest.fn((_project, groups) => groups.map(rows => rows.map(row => ({...row, warehouseQuantity: row.quantity, personalQuantity: 0, warehouseMaterialId: 8}))));
  render(<ManualWorkAssignmentsPanel {...props} getWorkMaterialRows={() => [{id: 8, name: 'Плёнка', unit: 'м2', quantity: 4}]} prepareWorkMaterialGroups={prepare}/>);
  open(); fill();
  fireEvent.click(screen.getByRole('checkbox', {name: /Плёнка/}));
  fireEvent.change(screen.getByLabelText('Количество Плёнка'), {target: {value: '1.5'}});
  fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
  await waitFor(() => expect(sendWorkBatch).toHaveBeenCalledTimes(1));
  expect(prepare).toHaveBeenCalled();
  expect(sendWorkBatch.mock.calls[0][0].commands[0].payload.materialsUsed[0]).toMatchObject({name: 'Плёнка', quantity: 1.5, warehouseMaterialId: 8});
});
test('retains form when the work submission fails', async () => {
  sendWorkBatch.mockRejectedValueOnce(new Error('Ошибка сервера'));
  render(<ManualWorkAssignmentsPanel {...props}/>);
  open(); fill();
  fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Ошибка сервера'));
  expect(screen.getByLabelText('Объём (ч)')).toHaveValue(4);
  expect(clearWorkBatch).not.toHaveBeenCalled();
});
test('does not offer a room belonging to another company', () => {
  render(<ManualWorkAssignmentsPanel {...props} rooms={[{id: 21, companyId: 4, projectId: 9, name: 'Чужое'}]}/>);
  open();
  expect(screen.queryByRole('option', {name: 'Чужое'})).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Помещение')).not.toBeInTheDocument();
});
test('legacy fractional remainder can be submitted in full', async () => {
  const previous = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({id: 43})});
  try {
    const fractional = {...item, quantity: 0.3, confirmedQuantity: 0.1};
    const confirmed = [{contractItemId: 14, companyId: 3, projectId: 9, masterId: 5, quantity: 0.1, status: 'Подтверждено'}];
    render(<ManualWorkAssignmentsPanel {...props} items={[fractional]} journal={confirmed} materialV2={false}/>);
    expect(screen.getByText(/Доступно: 0.2 ч/)).toBeInTheDocument();
    open();
    fireEvent.change(screen.getByLabelText('Объём (ч)'), {target: {value: '0.2'}});
    fireEvent.change(screen.getByLabelText('Помещение'), {target: {value: '21'}});
    expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeEnabled();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Работа отправлена на проверку'));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).quantity).toBe(0.2);
  } finally { global.fetch = previous; }
});
test('legacy mode submits one scoped journal request and never supplies prices', async () => {
  const previous = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({id: 42})});
  try {
    render(<ManualWorkAssignmentsPanel {...props} materialV2={false}/>); open(); fill();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Работа отправлена на проверку'));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/work-journal'); expect(opts.headers['X-Company-Id']).toBe('3');
    expect(JSON.parse(opts.body)).not.toHaveProperty('pricePerUnit');
  } finally { global.fetch = previous; }
});
test('legacy unknown outcome blocks new sends until a journal reload', async () => {
  const previous = global.fetch;
  global.fetch = jest.fn().mockRejectedValue(new TypeError('Network error'));
  try {
    render(<ManualWorkAssignmentsPanel {...props} materialV2={false}/>); open(); fill();
    fireEvent.click(screen.getByRole('button', {name: 'Отправить на проверку'}));
    await waitFor(() => expect(screen.getByText('Перед повторной отправкой обновите журнал и проверьте наличие записи.')).toBeInTheDocument());
    expect(screen.getByRole('button', {name: 'Отправить на проверку'})).toBeDisabled();
  } finally { global.fetch = previous; }
});
