import { buildComputedNotifications, notificationsForUser } from './notificationUtils';

test('an open prescription on the foreman object is a notification he can see', () => {
  const user = { id: 8, role: 'прораб', name: 'Пётр', assignedProjects: ['Общее'] };
  const rows = buildComputedNotifications({
    user,
    prescriptionsList: [
      { id: 4, projectName: 'Общее', status: 'Открыто', violation: 'Нет ограждения' },
      { id: 5, projectName: 'Другой', status: 'Открыто', violation: 'Чужое' },
    ],
  });
  expect(rows.map(row => row.text)).toEqual(['Общее: Нет ограждения']);
  expect(notificationsForUser(rows, user)).toHaveLength(1);
});

test('the object responsible receives the prescription even without the foreman role', () => {
  const user = { id: 4, role: 'мастер', name: 'Иван' };
  const rows = buildComputedNotifications({
    user,
    projects: [{ name: 'Общее', responsible: 'Иван' }],
    prescriptionsList: [{ id: 9, projectName: 'Общее', status: 'Открыто', violation: 'Нет ограждения' }],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0].text).toContain('Нет ограждения');
  expect(notificationsForUser(rows, user)).toHaveLength(1);
});

test('customer review follows the author and selected project even without an assignee', () => {
  const user = { id: 7, role: 'заказчик', name: 'Автор', companyId: 2 };
  const cabinetProject = { id: 3, companyId: 2, name: 'Корпус' };
  const remark = {
    id: 1, companyId: 2, projectId: 3, projectName: 'Корпус', createdByUserId: '7',
    status: 'На проверке', responsible: '', violation: 'Проверить откос',
  };
  const rows = buildComputedNotifications({
    user, cabinetProject,
    prescriptionsList: [
      remark,
      { ...remark, id: 2, createdByUserId: 8, responsible: user.name, violation: 'Другое замечание' },
      { ...remark, id: 3, projectId: 4 },
      { ...remark, id: 4, companyId: 5 },
      { ...remark, id: 5, status: 'Открыто' },
      { ...remark, id: 6, status: 'Закрыто' },
      { ...remark, id: 7, createdByUserId: null },
    ],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0].recipientUserId).toBe(user.id);
  expect(rows[0].text).toBe('Корпус: Проверить откос');
});
