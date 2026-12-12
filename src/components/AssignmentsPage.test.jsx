import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AssignmentsPage, { isTaskAssignedToUser, isTaskOverdue } from './AssignmentsPage';

jest.mock('../features/assignment-daily-drafts/AssignmentDailyDraftPreviewPanel', () => () => (
  <div>Дублирующий черновик назначений</div>
));

test('keeps brigade work assignment out of the general поручения page', () => {
  render(
    <AssignmentsPage
      C={{
        accent: '#f60', accentLight: '#321', border: '#456', bg: '#012', bgWhite: '#123',
        text: '#fff', textSec: '#ccd', textMuted: '#99a', info: '#39f', infoLight: '#123',
        infoBorder: '#369', success: '#3c9', successLight: '#132', successBorder: '#396',
        warning: '#fc3', warningLight: '#321', warningBorder: '#963', danger: '#f66',
        dangerLight: '#311', dangerBorder: '#933',
      }}
      aiTasks={[]}
      projects={[]}
      users={[]}
      user={{role: 'директор', name: 'Директор'}}
      btnB={{}}
      btnG={{}}
      btnO={{}}
      btnR={{}}
      card={{}}
      inp={{}}
    />,
  );

  expect(screen.getByRole('heading', {name: 'Поручения'})).toBeInTheDocument();
  expect(screen.queryByText('Дублирующий черновик назначений')).not.toBeInTheDocument();
});

test('a new assignment cannot be addressed to a platform role', () => {
  render(
    <AssignmentsPage
      C={{
        accent: '#f60', accentLight: '#321', border: '#456', bg: '#012', bgWhite: '#123',
        text: '#fff', textSec: '#ccd', textMuted: '#99a', info: '#39f', infoLight: '#123',
        infoBorder: '#369', success: '#3c9', successLight: '#132', successBorder: '#396',
        warning: '#fc3', warningLight: '#321', warningBorder: '#963', danger: '#f66',
        dangerLight: '#311', dangerBorder: '#933',
      }}
      aiTasks={[]}
      projects={[{ id: 1, name: 'Объект' }]}
      users={[
        { id: 2, name: 'Сметчик', role: 'сметчик' },
        { id: 3, name: 'Владелец', role: 'system_owner' },
      ]}
      user={{ role: 'директор', name: 'Директор' }}
      btnB={{}} btnG={{}} btnO={{}} btnR={{}} card={{}} inp={{}}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Поручение/ }));
  const role = screen.getByLabelText('Роль исполнителя');
  const values = within(role).getAllByRole('option').map(option => option.textContent);
  expect(values.join(' ')).not.toMatch(/Владелец платформы|Поддержка платформы/);
  expect(values).toContain('Сметчик');
});

test('a task due 2026-12-15 is not overdue on 2026-12-12 in Moscow', () => {
  expect(isTaskOverdue({ dueDate: '2026-12-15', status: 'Новое' }, '2026-12-12')).toBe(false);
  expect(isTaskOverdue({ dueDate: '2026-12-11T21:30:00.000Z', status: 'Новое' }, '2026-12-12')).toBe(false);
  expect(isTaskOverdue({ dueDate: '2026-12-11', status: 'Новое' }, '2026-12-12')).toBe(true);
});

test('a task assigned to the foreman role counts as mine for that company role', () => {
  const task = { assignedRole: 'прораб', assignedTo: '', status: 'Новое' };
  expect(isTaskAssignedToUser(task, { role: 'прораб', name: 'Пётр' })).toBe(true);
  expect(isTaskAssignedToUser(task, { role: 'user', name: 'Пётр' }, 'прораб')).toBe(true);
  expect(isTaskAssignedToUser({ ...task, assignedTo: 'Другой' }, { role: 'прораб', name: 'Пётр' })).toBe(false);
});
