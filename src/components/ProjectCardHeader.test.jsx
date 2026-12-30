import React from 'react';
import { render, screen } from '@testing-library/react';
import { CompanyTimeZone } from '../utils/moscowTime';
import ProjectCardHeader from './ProjectCardHeader';

test('object header money uses a comma and keeps kopecks', () => {
  render(
    <ProjectCardHeader
      C={{ text: '#111', textSec: '#333', textMuted: '#666' }}
      btnG={{}}
      badge={() => ({})}
      project={{ name: 'Объект', status: 'В работе', client: 'Заказчик', budget: 0 }}
      statusColors={{ 'В работе': ['#0a0', '#efe', '#9c9'] }}
      isOpen={false}
      total={700.63}
      canSeeFinance
      canManage={false}
      canArchive={false}
      onToggle={() => {}}
      onEdit={() => {}}
      onArchive={() => {}}
    />,
  );
  expect(screen.getByText(/700,63 ₽/)).toBeInTheDocument();
  expect(screen.getByText(/0,00 ₽/)).toBeInTheDocument();
  expect(screen.queryByText(/700\.63/)).not.toBeInTheDocument();
});

test('project disclosure, editing and archiving are three independent buttons', () => {
  const onToggle = jest.fn();
  const onEdit = jest.fn();
  const onArchive = jest.fn();
  render(<ProjectCardHeader C={{}} project={{name:'Школа',status:'В работе'}}
    statusColors={{'В работе':[]}} badge={() => ({})} canManage canArchive isOpen={false}
    onToggle={onToggle} onEdit={onEdit} onArchive={onArchive} />);
  const open = screen.getByRole('button',{name:'Открыть проект Школа'});
  expect(open).toHaveAttribute('aria-expanded','false');
  screen.getByRole('button',{name:'Изменить'}).click();
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(onArchive).not.toHaveBeenCalled();
  screen.getByRole('button',{name:'В архив'}).click();
  expect(onArchive).toHaveBeenCalledTimes(1);
  expect(onToggle).not.toHaveBeenCalled();
  open.click();
  expect(onToggle).toHaveBeenCalledTimes(1);
});

test.each([
  ['2028-02-29', 'America/Los_Angeles', '29.02.2028'],
  ['2026-12-31T21:30:00Z', 'Europe/Moscow', '01.01.2027 00:30'],
  ['2026-12-31T20:15:00Z', 'Asia/Yekaterinburg', '01.01.2027 01:15'],
  ['по договору', 'Europe/Moscow', 'по договору'],
])('project deadline %s matches the home screen in %s', (deadline, zone, label) => {
  const project = {name: 'Корпус', status: 'В работе', deadline, budget: 701};
  render(<CompanyTimeZone.Provider value={zone}>
    <ProjectCardHeader C={{}} project={project} statusColors={{'В работе': []}}
      badge={() => ({})} isOpen={false} canSeeFinance={false} canManage={false} canArchive={false} />
  </CompanyTimeZone.Provider>);
  expect(screen.getByText('📅 ' + label)).toBeVisible();
  expect(screen.queryByText(/₽/)).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(project.deadline).toBe(deadline);
});

test('no duplicate deadline when a summary is supplied and no calendar for an empty deadline', () => {
  const props = {C: {}, statusColors: {'В работе': []}, badge: () => ({}), isOpen: true};
  const project = {name: 'Корпус', status: 'В работе', deadline: ''};
  const {rerender} = render(<ProjectCardHeader {...props} project={project}/>);
  expect(screen.queryByText(/📅/)).toBeNull();
  rerender(<ProjectCardHeader {...props} project={{...project, deadline: '2027-01-01'}}
    summary={<span>Срок · 01.01.2027</span>}/>);
  expect(screen.getByText('Срок · 01.01.2027')).toBeVisible();
  expect(screen.queryByText(/📅/)).toBeNull();
});
