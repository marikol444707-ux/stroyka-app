import { projectTeamFromStaff, staffAssignmentPayload, staffHasActiveCompanyBinding } from './projectTeamUtils';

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

test('moved employee stays in the old object archive and joins the new object team', () => {
  const moved = {
    id: 8, companyId: 2, name: 'Переведённый мастер', role: 'мастер', project: 'Сад', status: 'Активен',
    accessUserId: 48, accessRole: 'мастер', accessActive: true,
    accessAssignedProjects: ['Сад'], assignedProjectHistory: ['Школа'],
  };
  const school = projectTeamFromStaff({ staff: [moved], project, companyId: 2 });
  const garden = projectTeamFromStaff({
    staff: [moved], project: { id: 12, companyId: 2, name: 'Сад' }, companyId: 2,
  });
  expect(school.active).toEqual([]);
  expect(school.archive.map(row => row.id)).toEqual([8]);
  expect(garden.active.map(row => row.id)).toEqual([8]);
  expect(garden.archive).toEqual([]);
});

test('same name does not copy a foreign company role or membership', () => {
  const team = projectTeamFromStaff({ staff, project, companyId: 2 });
  const namesake = team.active.find(row => row.id === 3);
  expect(namesake.systemRole).toBe('');
  expect(namesake.accessActive).toBe(false);
  expect(team.active.concat(team.archive).some(row => row.id === 6)).toBe(false);
  expect(staffHasActiveCompanyBinding({ name: 'Анна Прораб', accessRole: 'директор' })).toBe(false);
});

test('assignment payload adds and removes one object without duplicating names', () => {
  const row = staff[1];
  expect(staffAssignmentPayload(row, 'Школа', { assign: true }).assignedProjects).toEqual(['Школа', 'Сад']);
  expect(staffAssignmentPayload(row, 'Сад', { assign: false }).assignedProjects).toEqual(['Школа']);
});

test('unlinked staff transfer sends only the new primary object', () => {
  const row = staff[2];
  expect(staffHasActiveCompanyBinding(row)).toBe(false);
  expect(staffAssignmentPayload(row, 'Сад', { assign: true }).assignedProjects).toEqual(['Сад']);
  expect(staffAssignmentPayload(row, 'Школа', { assign: false }).assignedProjects).toEqual([]);
});
