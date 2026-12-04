import { journalRowMatchesProject } from './journalProjectMatch';

const school = { id: 17, companyId: 4, name: 'Лицей' };
const otherSchool = { id: 18, companyId: 4, name: 'Лицей' };
const projects = [school, otherSchool];

test('same-named objects do not share reports that already have an id', () => {
  const own = { id: 1, projectId: 17, companyId: 4, project: 'Лицей', description: 'Свой' };
  const foreign = { id: 2, projectId: 18, companyId: 4, project: 'Лицей', description: 'Чужой' };
  expect(journalRowMatchesProject(own, school, projects)).toBe(true);
  expect(journalRowMatchesProject(foreign, school, projects)).toBe(false);
});

test('a renamed object keeps the report that stores its id', () => {
  const row = { id: 1, projectId: 17, companyId: 4, project: 'Старое имя' };
  expect(journalRowMatchesProject(row, { ...school, name: 'Новое имя' }, [
    { ...school, name: 'Новое имя' },
    otherSchool,
  ])).toBe(true);
});

test('an old report without an id uses the name only when it is unique', () => {
  const legacy = { id: 3, companyId: 4, project: 'Лицей' };
  expect(journalRowMatchesProject(legacy, school, projects)).toBe(false);
  expect(journalRowMatchesProject(legacy, school, [school])).toBe(true);
});

test('another company is never attached by a matching name or id', () => {
  const row = { id: 4, projectId: 17, companyId: 9, project: 'Лицей' };
  expect(journalRowMatchesProject(row, school, [school])).toBe(false);
  expect(journalRowMatchesProject(
    { id: 5, companyId: 9, project: 'Лицей' },
    school,
    [school],
  )).toBe(false);
});
