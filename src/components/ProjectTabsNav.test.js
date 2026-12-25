import React from 'react';
import { render } from '@testing-library/react';
import ProjectTabsNav, { projectTabGroupsForRole } from './ProjectTabsNav';

describe('projectTabGroupsForRole', () => {
  it('keeps project materials under Object instead of Finance for leadership', () => {
    const groups = projectTabGroupsForRole('директор');
    const finance = groups.find(group => group.id === 'finance');
    const object = groups.find(group => group.id === 'object');

    expect(finance.tabs).toEqual(['Финансы', 'Смета']);
    expect(object.tabs).toContain('Материалы');
  });

  it('keeps project materials available to the foreman under Object', () => {
    const groups = projectTabGroupsForRole('прораб');
    const object = groups.find(group => group.id === 'object');

    expect(object.tabs).toContain('Материалы');
  });
});

it('keeps estimates but removes finance and brigade settlements for chief engineer',()=>{
  const names=projectTabGroupsForRole('главный_инженер').flatMap(group=>group.tabs);
  expect(names).toContain('Смета');
  expect(names).not.toContain('Финансы');
  expect(names).not.toContain('Расчёт с бригадой');
});

test('keeps a newly selected journal tab inside the scroller on a narrow screen', () => {
  const nav = tab => <ProjectTabsNav C={{}} role="директор" activeProjectTab={tab} />;
  const {container, rerender, getByText} = render(nav('Журнал ТБ'));
  const row = container.querySelector('.project-nav-tabs');
  row.getBoundingClientRect = () => ({left:30, right:290});
  getByText('Предписания').getBoundingClientRect = () => ({left:210, right:330});
  rerender(nav('Предписания'));
  expect(row.scrollLeft).toEqual(110);
});


test.each(['главный_инженер','прораб'])('both work journal and weather are in Works for %s',role=>{
  const groups=projectTabGroupsForRole(role);
  expect(groups.find(group=>group.id==='work').tabs).toEqual(expect.arrayContaining(['Производство работ','Погода']));
  expect(groups.find(group=>group.id==='journals').tabs).not.toContain('Производство работ');
  expect(groups.find(group=>group.id==='journals').hiddenTabs||[]).not.toContain('Погода');
});
