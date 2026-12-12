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
