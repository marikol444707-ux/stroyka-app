import { projectTeamFromStaff, staffHasActiveCompanyBinding } from './projectTeamUtils';

const project = { id: 11, companyId: 2, name: 'Школа' };

const staff = [
  {
    id: 1, companyId: 2, name: 'Анна Прораб', role: 'прораб', project: 'Школа', status: 'Активен',
    accessUserId: 41, accessRole: 'прораб', accessActive: true,
    accessAssignedProjects: ['Школа'], accessAssignedPackages: ['Корпус А'],
  },
  {
    id: 2, companyId: 2, name: 'Борис Мастер', role: 'мастер', project: 'Сад', status: 'Активен',
    accessUserId: 42, accessRole: 'мастер', accessActive: true,
    accessAssignedProjects: ['Школа', 'Сад'], accessAssignedPackages: ['Отделка'],
  },
  {
    id: 3, companyId: 2, name: 'Анна Прораб', role: 'мастер', project: 'Школа', status: 'Активен',
  },
  {
    id: 4, companyId: 2, name: 'Уволенный сотрудник', role: 'мастер', project: 'Школа', status: 'Уволен',
    lastAccessRole: 'мастер', lastAssignedProjects: ['Школа'], lastAssignedPackages: ['Кровля'],
    accessActive: false, firedDate: '2026-12-01',
  },
  {
    id: 5, companyId: 2, name: 'Снятый с объекта', role: 'прораб', project: 'Сад', status: 'Активен',
    lastAssignedProjects: ['Школа'], lastAccessRole: 'прораб', accessActive: false,
  },
  {
    id: 6, companyId: 3, name: 'Чужой сотрудник', role: 'прораб', project: 'Школа', status: 'Активен',
    accessUserId: 99, accessRole: 'директор', accessActive: true, accessAssignedProjects: ['Школа'],
  },
  {
    id: 7, companyId: 2, name: 'Другой объект', role: 'мастер', project: 'Лицей', status: 'Активен',
    accessAssignedProjects: ['Лицей'],
  },
];

test('active object team uses staff and membership links of the same company', () => {
  const team = projectTeamFromStaff({ staff, project, companyId: 2 });
  expect(team.active.map(row => row.id)).toEqual([1, 3, 2]);
  expect(team.active.find(row => row.id === 1)).toMatchObject({
    name: 'Анна Прораб',
    position: 'прораб',
    systemRole: 'прораб',
    packages: ['Корпус А'],
  });
  expect(team.active.find(row => row.id === 2).packages).toEqual(['Отделка']);
});

test('archive keeps dismissed and unbound members apart from the active team', () => {
  const team = projectTeamFromStaff({ staff, project, companyId: 2 });
  expect(team.archive.map(row => row.id).sort()).toEqual([4, 5]);
  expect(team.active.map(row => row.id)).not.toEqual(expect.arrayContaining([4, 5]));
  expect(team.archive.find(row => row.id === 4)).toMatchObject({
    status: 'Уволен',
    systemRole: '',
    lastSystemRole: 'мастер',
    packages: ['Кровля'],
  });
});

test('same name does not copy a foreign company role or membership', () => {
  const team = projectTeamFromStaff({ staff, project, companyId: 2 });
  const namesake = team.active.find(row => row.id === 3);
  expect(namesake.systemRole).toBe('');
  expect(namesake.accessActive).toBe(false);
  expect(team.active.concat(team.archive).some(row => row.id === 6)).toBe(false);
  expect(staffHasActiveCompanyBinding({ name: 'Анна Прораб', accessRole: 'директор' })).toBe(false);
});
