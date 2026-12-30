import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AssignmentsPage from './AssignmentsPage';

const draftProps = {
  C: {}, selectedCompanyId: 2, user: { role: 'директор', companyId: 2 },
  projects: [{ id: 1, name: 'Корпус' }, { id: 2, name: 'Склад' }],
  users: [
    { id: 11, name: 'Первый', role: 'прораб', companyId: 2, assignedProjects: [' Корпус '] },
    { id: 12, name: 'Второй', role: 'прораб', companyId: 2, assignedProjects: ['Склад'] },
    { id: 13, name: 'Отключён', role: 'прораб', companyId: 2, active: false },
    { id: 14, name: 'Чужой', role: 'прораб', companyId: 3 },
    { id: 15, name: 'Общий', role: 'сметчик', companyId: 2, assignedProjects: [] },
  ],
};
const changeField = (field, value) => fireEvent.change(field, { target: { value } });

test.each([true, false])('switching project clears only ineligible draft recipients (mobile %s)', async isMobile => {
  const createAiTask = jest.fn().mockResolvedValue({ id: 9 });
  render(<AssignmentsPage {...draftProps} isMobile={isMobile} createAiTask={createAiTask}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Поручение' }));
  const recipient = screen.getByLabelText('Исполнитель');
  expect(recipient).toHaveTextContent('Первый');
  expect(recipient).not.toHaveTextContent(/Отключён|Чужой|Второй/);
  changeField(recipient, 'Первый');
  fireEvent.click(screen.getByText('Еще поручение'));
  const second = screen.getAllByLabelText('Исполнитель')[1];
  changeField(second, 'Общий');
  screen.getAllByPlaceholderText('Что нужно сделать').forEach((field, i) => changeField(field, 'Осмотр ' + i));
  screen.getAllByLabelText('Срок поручения').forEach(field => changeField(field, '2027-01-15'));
  const submit = screen.getByRole('button', { name: 'Создать 2' });
  expect(submit).toBeEnabled();
  changeField(screen.getByLabelText('Объект поручения'), 'Склад');
  expect(recipient).not.toHaveTextContent(/Первый|Отключён|Чужой/);
  expect(recipient).toHaveValue('');
  expect(second).toHaveValue('Общий');
  expect(submit).toBeDisabled();
  changeField(recipient, 'Второй');
  fireEvent.click(submit);
  await waitFor(() => expect(createAiTask).toHaveBeenCalledTimes(2));
  const payloads = createAiTask.mock.calls.map(([row]) => [
    row.projectName, row.title, row.assignedTo, JSON.parse(row.actionPayload).assignedUserId,
  ]);
  expect(payloads).toEqual([['Склад', 'Осмотр 0', 'Второй', '12'], ['Склад', 'Осмотр 1', 'Общий', '15']]);
});

test('a directory refresh cannot silently replace the selected person with a namesake', () => {
  const { rerender } = render(<AssignmentsPage {...draftProps}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Поручение' }));
  changeField(screen.getByLabelText('Исполнитель'), 'Первый');
  changeField(screen.getByPlaceholderText('Что нужно сделать'), 'Проверка');
  changeField(screen.getByLabelText('Срок поручения'), '2027-01-15');
  const submit = screen.getByRole('button', { name: 'Создать' });
  expect(submit).toBeEnabled();
  rerender(<AssignmentsPage {...draftProps} users={[{ ...draftProps.users[0], id: 99 }]}/>);
  expect(screen.getByLabelText('Исполнитель')).toHaveValue('');
  expect(submit).toBeDisabled();
});

test('identical active names across roles are ambiguous even if one works elsewhere', () => {
  const duplicate = { id: 77, name: 'ПЕРВЫЙ', role: 'мастер', assignedProjects: ['Склад'] };
  render(<AssignmentsPage {...draftProps} users={[...draftProps.users, duplicate]}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Поручение' }));
  changeField(screen.getByLabelText('Роль исполнителя'), 'прораб');
  expect(screen.getByLabelText('Исполнитель')).not.toHaveTextContent(/Первый|Второй|Чужой|Отключён/);
  expect(screen.getByText('Нет доступных исполнителей этой роли на объекте')).toBeInTheDocument();
});
