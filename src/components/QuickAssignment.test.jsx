import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { buildAppShellProps } from '../features/app-shell/buildAppShellProps';
import { getQuickActionsForUser } from '../features/quick-actions/quickActionRegistry';
import { AssignmentLink } from '../features/notifications/AssignmentLink';
import { buildAppMenuItems } from './AppMenuItems';
import AppWorkflowModals from './AppWorkflowModals';
import AppSecondaryPages from './AppSecondaryPages';

jest.mock('../app/lazyComponents', () => ({
  ScanInvoiceModal: () => null,
  QuickActionsModal: require('./QuickActionsModal').default,
  AssignmentsPage: require('./AssignmentsPage').default,
}));

const projects = [{id: 1, name: 'Первый'}, {id: 2, name: 'Второй'}];
const createAiTask = jest.fn();

function Shell({role = 'директор', page = 'projects', expandedProject = 2, company = 7,
  mode = 'company', canAccess = () => true, initialLink = null, sites = projects, aiTasks = [], users = []}) {
  const link = React.useState(initialLink);
  const [activePage, navigateTo] = React.useState(page);
  const [showQuickActions, setShowQuickActions] = React.useState(page !== 'assignments');
  const props = buildAppShellProps({
    activePage, allMenuItems: buildAppMenuItems(), user: {id: 4, companyId: company, role},
    companyContext: {mode, selectedCompanyId: company},
    shellOverlayState: {showQuickActions, setShowQuickActions},
    coreRuntime: {navigateTo, canAccess, createAiTask},
    appMainState: {projects: sites, expandedProject, users, aiTasks},
    ui: {C: {border: '#ccc'}},
  });
  return <AssignmentLink.Provider value={link}>
    {activePage === 'assignments' && <button onClick={() => setShowQuickActions(true)}>Быстрые действия</button>}
    {showQuickActions && <AppWorkflowModals {...props.appWorkflowModalsProps}/>}
    <AppSecondaryPages {...props.appSecondaryPagesProps}/>
  </AssignmentLink.Provider>;
}

const begin = () => fireEvent.click(screen.getByRole('button', {name: 'Создать поручение'}));
const project = () => screen.getByLabelText('Объект поручения');

test('из карточки открывается черновик для выбранного объекта без отправки и дублей меню', () => {
  const view = render(<Shell/>);
  for (const name of ['Проекты', 'Склад', 'Чат', 'Поручения']) {
    expect(screen.queryByRole('button', {name})).toBeNull();
  }
  for (const name of ['Принять товар', 'Передать материал', 'Расход по объекту', 'Мои траты']) {
    expect(screen.getByRole('button', {name})).toBeEnabled();
  }
  begin();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(project()).toHaveValue('Второй');
  fireEvent.change(screen.getByPlaceholderText('Что нужно сделать'), {target: {value: 'Проверить объём'}});
  view.rerender(<Shell company={8}/>);
  expect(screen.queryByText('Новое поручение')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Поручение'}));
  expect(screen.getByPlaceholderText('Что нужно сделать')).toHaveValue('');
  expect(createAiTask).not.toHaveBeenCalled();
});

test('на главной не подставляется последний открытый объект', () => {
  render(<Shell page="dashboard" role="прораб"/>);
  begin();
  expect(project()).toHaveValue('');
  fireEvent.change(project(), {target: {value: 'Первый'}});
  expect(project()).toHaveValue('Первый');
});

test('архивный объект не подменяется другим активным', () => {
  render(<Shell sites={[projects[0], {...projects[1], archived: true}]}/>);
  begin();
  expect(project()).toHaveValue('');
});

test('контекст объекта сохраняется до загрузки списка', () => {
  const view = render(<Shell sites={[]}/>);
  begin();
  view.rerender(<Shell/>);
  expect(project()).toHaveValue('Второй');
});

test.each([{role: 'технадзор'}, {mode: 'all_companies'}, {canAccess: id => id !== 'assignments'}])(
  'создание недоступно без роли, отдельной компании или доступа к разделу (%#)', options => {
    render(<Shell {...options}/>);
    expect(screen.queryByText('Создать поручение')).toBeNull();
  }
);

test.each([{userId: 8, companyId: 7}, {userId: 4, companyId: 8}])(
  'старый переход для другого сотрудника или компании не открывает форму (%#)', target => {
    render(<Shell page="assignments" initialLink={{...target, intent:'create', projectId:2}}/>);
    expect(screen.queryByText('Новое поручение')).toBeNull();
  }
);

test('отдельное меню MAX сохраняет переходы в разделы', () => {
  const labels = getQuickActionsForUser('директор', {surface: 'max'}).map(item => item.label);
  expect(labels).toEqual(expect.arrayContaining(['Проекты', 'Склад', 'Чат', 'Поручения']));
});

test('быстрое создание показывает поручение в открытых даже после поиска во входящих', async () => {
  const users = [{id: 11, name: 'Мастер А', role: 'мастер'}];
  const task = {id: 31, companyId: 7, projectName: 'Второй', title: 'Проверить узел',
    assignedTo: 'Мастер А', assignedRole: 'мастер', status: 'Новое'};
  createAiTask.mockResolvedValueOnce(task);
  const view = render(<Shell users={users}/>);
  begin();
  expect(screen.getByRole('button',{name:/Открытые/})).toHaveAttribute('aria-pressed','true');
  fireEvent.click(screen.getByRole('button',{name:/На согласование/}));
  expect(screen.getByRole('button',{name:/На согласование/})).toHaveAttribute('aria-pressed','true');
  fireEvent.change(screen.getByPlaceholderText('Поиск по поручениям'),{target:{value:'Старый запрос'}});
  fireEvent.change(screen.getByPlaceholderText('Что нужно сделать'),{target:{value:task.title}});
  fireEvent.change(screen.getByLabelText('Исполнитель'),{target:{value:task.assignedTo}});
  fireEvent.change(screen.getByLabelText('Срок поручения'),{target:{value:'2026-12-31'}});
  fireEvent.click(screen.getByText('Создать'));
  await waitFor(() => expect(screen.queryByText('Новое поручение')).toBeNull());
  expect(createAiTask).toHaveBeenCalledTimes(1);
  view.rerender(<Shell users={users} aiTasks={[task]}/>);
  expect(screen.getByRole('button',{name:/Открытые/})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByPlaceholderText('Поиск по поручениям')).toHaveValue('');
  expect(screen.getByText(task.title)).toBeInTheDocument();
});

test('быстрое создание из уже открытого реестра требует явного выбора объекта', () => {
  render(<Shell page="assignments"/>);
  fireEvent.click(screen.getByRole('button', {name: 'Быстрые действия'}));
  begin();
  expect(project()).toHaveValue('');
  expect(screen.getByRole('button', {name: 'Создать', exact: true})).toBeDisabled();
  fireEvent.change(project(), {target: {value: 'Второй'}});
  expect(project()).toHaveValue('Второй');
});

test('не переносит заполненный черновик на другой объект при быстром создании', () => {
  render(<Shell page="assignments"/>);
  fireEvent.click(screen.getByRole('button', {name: 'Поручение'}));
  fireEvent.change(screen.getByPlaceholderText('Что нужно сделать'), {target: {value: 'Уже введённое поручение'}});
  expect(project()).toHaveValue('Первый');
  fireEvent.click(screen.getByRole('button', {name: 'Быстрые действия'}));
  begin();
  expect(screen.getByPlaceholderText('Что нужно сделать')).toHaveValue('Уже введённое поручение');
  expect(project()).toHaveValue('Первый');
  expect(screen.getByRole('alert')).toHaveTextContent('Сначала завершите текущий черновик');
});

test('быстрое создание из открытого реестра выбирает единственный объект', () => {
  render(<Shell page="assignments" sites={[projects[1]]}/>);
  fireEvent.click(screen.getByRole('button', {name: 'Быстрые действия'}));
  begin();
  expect(project()).toHaveValue('Второй');
});
