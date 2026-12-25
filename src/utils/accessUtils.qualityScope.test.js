import { visibleProjectsForUser } from './accessUtils';

const projects = [{ name: 'Школа' }, { name: 'Лицей' }];

test('construction control without assignment sees no objects', () => {
  expect(visibleProjectsForUser(projects, { role: 'стройконтроль', assignedProjects: [] })).toEqual([]);
});

test('supervisor sees only assigned objects', () => {
  expect(visibleProjectsForUser(projects, { role: 'технадзор', assignedProjects: ['Школа'] })).toEqual([{ name: 'Школа' }]);
});
