import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ActionDialogHost from './ActionDialogHost';
import { confirmAction, promptAction } from '../../utils/actionDialogs';
import { createPersonnelActions } from '../../features/personnel/personnelActions';

test('confirmation uses Да and Отмена and does not proceed on cancel', async () => {
  render(<ActionDialogHost />);
  let pending;
  await act(async () => { pending = confirmAction('Удалить строку?'); });
  expect(await screen.findByRole('alertdialog', { name: 'Подтверждение' })).toHaveTextContent('Удалить строку?');
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  await expect(pending).resolves.toBe(false);
});

test('confirmation resolves only after Да', async () => {
  render(<ActionDialogHost />);
  let pending;
  await act(async () => { pending = confirmAction('Провести действие?'); });
  fireEvent.click(await screen.findByRole('button', { name: 'Да' }));
  await expect(pending).resolves.toBe(true);
});

test('a required prompt error stays until the field is corrected', async () => {
  render(<ActionDialogHost />);
  let pending;
  await act(async () => { pending = promptAction({
    title: 'Комментарий',
    fields: [{ name: 'note', label: 'Причина', required: true }],
  }); });
  fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Заполните поле «Причина»');
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть ошибку' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Заполните поле «Причина»');
  fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Нет назначения' } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await expect(pending).resolves.toEqual({ note: 'Нет назначения' });
});

test('personnel password is typed into a password field and a server error stays in the dialog', async () => {
  const refreshData = jest.fn();
  global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({ detail: 'Пароль отклонён сервером' }) }));
  const actions = createPersonnelActions({
    API: '/api',
    ROLE_LABELS: { мастер: 'Мастер' },
    users: [{ id: 4, email: 'clerk@example.test', role: 'мастер', name: 'Иван' }],
    projects: [],
    readApiResult: async response => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || 'Ошибка');
      return body;
    },
    refreshData,
  });
  render(<ActionDialogHost />);
  let pending;
  await act(async () => { pending = actions.resetStaffAccessPassword(
    { id: 4, email: 'clerk@example.test', role: 'мастер', name: 'Иван' },
    { id: 9, name: 'Иван' },
  ); });
  const input = await screen.findByLabelText('Пароль');
  expect(input).toHaveAttribute('type', 'password');
  fireEvent.change(input, { target: { value: 'visible-secret' } });
  expect(input).toHaveValue('visible-secret');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить пароль' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Пароль отклонён сервером');
  expect(screen.getByLabelText('Пароль')).toHaveValue('visible-secret');
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'another-secret' } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  await pending;
  expect(refreshData).not.toHaveBeenCalled();
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body.password).toBe('visible-secret');
});

test('two synchronous clicks submit once and a failed save can be retried', async () => {
  render(<ActionDialogHost />);
  let resolveSave;
  const onSubmit = jest.fn().mockImplementationOnce(() => new Promise(resolve => { resolveSave = resolve; }))
    .mockResolvedValue(null);
  let pending;
  await act(async () => { pending = promptAction({
    title: 'Затраты', fields: [{name:'amount',label:'Сумма',defaultValue:'15'}], onSubmit,
  }); });
  const button = screen.getByText('Сохранить');
  act(() => { button.click(); button.click(); });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
  expect(screen.getByLabelText('Сумма')).toBeDisabled();
  await act(async () => { resolveSave('Проверьте сумму'); });
  expect(screen.getByRole('alert')).toHaveTextContent('Проверьте сумму');
  expect(screen.getByLabelText('Сумма')).toHaveValue('15');
  await act(async () => { button.click(); });
  await expect(pending).resolves.toEqual({amount:'15'});
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

test('a repeated click cannot confirm the next queued operation', async () => {
  render(<ActionDialogHost />);
  let first, second;
  await act(async () => {
    first = confirmAction('Отменить первую заявку?');
    second = confirmAction('Отменить вторую заявку?');
  });
  const yes = screen.getByText('Да');
  act(() => { yes.click(); yes.click(); });
  await expect(first).resolves.toBe(true);
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Отменить вторую заявку?');
  fireEvent.click(screen.getByText('Отмена'));
  await expect(second).resolves.toBe(false);
});
