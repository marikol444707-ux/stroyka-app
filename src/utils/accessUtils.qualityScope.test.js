import { visibleProjectsForUser } from './accessUtils';

const projects = [{ name: 'Школа' }, { name: 'Лицей' }];

test('construction control without assignment sees no objects', () => {
  expect(visibleProjectsForUser(projects, { role: 'стройконтроль', assignedProjects: [] })).toEqual([]);
});

test('supervisor sees only assigned objects', () => {
  expect(visibleProjectsForUser(projects, { role: 'технадзор', assignedProjects: ['Школа'] })).toEqual([{ name: 'Школа' }]);
});

test('project assignment matches either stored name or numeric project id', () => {
  const rows = [{ id: 5, name: 'Кисловодск — Лицей' }, { id: 8, name: 'Лицей' }];
  expect(visibleProjectsForUser(rows, { role: 'технадзор', assignedProjects: [5] })).toEqual([rows[0]]);
  expect(visibleProjectsForUser(rows, { role: 'стройконтроль', assignedProjects: ['5'] })).toEqual([rows[0]]);
});
