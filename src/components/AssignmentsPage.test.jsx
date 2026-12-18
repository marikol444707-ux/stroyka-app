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
  expect(screen.getAllByText('Сметчик / Сметчик')).toHaveLength(1);
  expect(screen.queryByText(/Владелец платформы/)).toBeNull();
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

describe('N77 N78 N98 assignment actions', () => {
  const task = {id:8, companyId:4, projectId:6, title:'Осмотр', status:'Новое', assignedRole:'бригадир'};
  const props = {C:{}, user:{role:'бригадир'}, aiTasks:[task], openAiTaskAction:jest.fn(), closeAiTask:jest.fn()};
  test('opens the assignment itself and shows only relevant filter roles', () => {
    render(<AssignmentsPage {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'Открыть'}));
    expect(props.openAiTaskAction).not.toHaveBeenCalled();
    expect(screen.getByRole('region',{name:'Осмотр'})).toBeInTheDocument();
    expect(within(screen.getByText('Все роли').parentElement).getAllByRole('option')).toHaveLength(2);
  });
  test('archives a closed task and retrieves it separately', () => {
    const closed = {...task, status:'Закрыто'};
    const leader = {...props, user:{role:'директор'}, aiTasks:[closed]};
    const view = render(<AssignmentsPage {...leader}/>);
    fireEvent.click(screen.getByText('Все'));
    fireEvent.click(screen.getByText('В архив'));
    expect(leader.closeAiTask).toHaveBeenCalledWith(8, {archive:true});
    view.rerender(<AssignmentsPage {...leader} aiTasks={[{...closed, archivedAt:'2026-12-13'}]}/>);
    expect(screen.queryByText('Осмотр')).toBeNull();
    fireEvent.click(screen.getByText('Архив'));
    expect(screen.getByText('Осмотр')).toBeInTheDocument();
  });
});

test('the reviewer must supply a reason and cannot review their own work', () => {
  const task={id:42,companyId:3,projectId:6,title:'Осмотр',status:'На проверке',
    assignedRole:'прораб',assignedTo:'Пётр',createdById:8,ownerScope:'company',
    latestReport:{id:93,authorId:7,text:'Готово'}};
  const props={C:{},aiTasks:[task],projects:[],users:[],closeAiTask:jest.fn(),card:{},btnO:{},btnR:{},btnB:{},btnG:{},inp:{}};
  const {rerender}=render(<AssignmentsPage {...props} user={{id:7,name:'Пётр',role:'директор'}}/>);
  expect(screen.queryByText(/Закрыть|Принять отчёт и закрыть/)).not.toBeInTheDocument();
  expect(screen.queryByText('Вернуть на доработку')).not.toBeInTheDocument();
  rerender(<AssignmentsPage {...props} user={{id:8,name:'Автор',role:'главный_инженер'}}/>);
  expect(screen.getByRole('button',{name:'Принять отчёт и закрыть'})).toBeEnabled();
  const revise=screen.getByRole('button',{name:'Вернуть на доработку'});
  expect(revise).toBeDisabled();
  fireEvent.change(screen.getByPlaceholderText('Для возврата укажите, что доработать'),{target:{value:'Нужен объём'}});
  fireEvent.click(revise);
  expect(props.closeAiTask).toHaveBeenCalledWith(42,{text:'Нужен объём',status:'На доработке',reportId:93});
});
