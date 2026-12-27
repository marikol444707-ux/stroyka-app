import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ProjectTeamPanel from './ProjectTeamPanel';
import ProjectOverviewTab from './ProjectOverviewTab';

const project = { id: 11, companyId: 2, name: 'Школа' };
const staff = [
  {
    id: 1, companyId: 2, name: 'Анна Прораб', role: 'прораб', project: 'Школа', status: 'Активен',
    accessUserId: 41, accessRole: 'прораб', accessActive: true,
    accessAssignedProjects: ['Школа'], accessAssignedPackages: ['Корпус А'],
  },
  {
    id: 3, companyId: 2, name: 'Анна Прораб', role: 'мастер', project: 'Школа', status: 'Активен',
  },
  {
    id: 4, companyId: 2, name: 'Уволенный сотрудник', role: 'мастер', project: 'Школа', status: 'Уволен',
    lastAssignedProjects: ['Школа'], lastAccessRole: 'мастер', accessActive: false,
  },
  {
    id: 6, companyId: 3, name: 'Чужой сотрудник', role: 'директор', project: 'Школа', status: 'Активен',
    accessUserId: 99, accessRole: 'директор', accessActive: true,
  },
];

const Icon = () => null;
const overviewCtx = (overrides = {}) => ({
  C: {}, FileText: Icon, ScrollText: Icon, QrCode: Icon, Plus: Icon, X: Icon,
  ProjectObjectLinksPanel: Icon, projectObjectLinks: () => [], buildJPRContent: () => '',
  showPreview: jest.fn(), brigadeContracts: [], estimatesList: [],
  visibleEstimatesForCurrentUser: rows => rows, projectPlanDone: () => ({ plan: 0 }),
  workJournal: [], newTask: '', user: null, staff, isMobile: false,
  companyContext: { selectedCompanyId: 2, selectedCompany: { role: 'директор' } },
  mobileExpandedRenderLists: {},
  setMobileExpandedRenderLists: jest.fn(),
  ...overrides,
});

test.each([false, true])('object card shows the active assigned team on %s layout', (isMobile) => {
  render(<ProjectTeamPanel
    C={{}}
    project={project}
    staff={staff}
    companyId={2}
    isMobile={isMobile}
  />);
  const active = screen.getByTestId('project-team-active');
  expect(within(active).getAllByText('Анна Прораб')).toHaveLength(2);
  expect(within(active).getByText(/роль: .*Прораб/)).toBeInTheDocument();
  expect(within(active).getByText(/Корпус А/)).toBeInTheDocument();
  expect(within(active).queryByText('Уволенный сотрудник')).toBeNull();
  expect(screen.queryByText('Чужой сотрудник')).toBeNull();
});

test('archive members stay in a separate collapsed list', () => {
  render(<ProjectTeamPanel C={{}} project={project} staff={staff} companyId={2} />);
  expect(screen.queryByTestId('project-team-archive')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Архив (1)' }));
  const archive = screen.getByTestId('project-team-archive');
  expect(within(archive).getByText('Уволенный сотрудник')).toBeInTheDocument();
  expect(within(screen.getByTestId('project-team-active')).queryByText('Уволенный сотрудник')).toBeNull();
});

test.each(['сметчик', 'стройконтроль', 'технадзор'])('overview hides the team panel for %s without staff access', (role) => {
  render(<ProjectOverviewTab project={project} ctx={overviewCtx({
    companyContext: { selectedCompanyId: 2, selectedCompany: { role } },
    staff: [],
  })} />);
  expect(screen.queryByRole('region', { name: 'Команда объекта' })).toBeNull();
  expect(screen.queryByText('На объект пока никто не назначен.')).toBeNull();
});

test('director can assign and remove a team member from the object card', async () => {
  const refreshData = jest.fn().mockResolvedValue(undefined);
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  const extra = {
    id: 8, companyId: 2, name: 'Новый мастер', role: 'мастер', project: 'Сад', status: 'Активен',
    accessUserId: 58, accessRole: 'мастер', accessActive: true,
    accessAssignedProjects: ['Сад'], accessAssignedPackages: ['Отделка'],
  };
  render(<ProjectTeamPanel
    C={{}}
    project={project}
    staff={[...staff, extra]}
    companyId={2}
    canManage
    actorRole="директор"
    API="/api"
    refreshData={refreshData}
  />);
  fireEvent.change(screen.getByLabelText('Сотрудник для назначения на объект'), { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить в команду' }));
  expect(fetch).toHaveBeenCalledWith('/api/staff/8/assignments', expect.objectContaining({
    method: 'PUT',
    headers: expect.objectContaining({ 'X-Company-Id': '2', 'X-Company-Mode': 'company' }),
  }));
  const assigned = JSON.parse(fetch.mock.calls[0][1].body);
  expect(assigned.assignedProjects).toEqual(['Сад', 'Школа']);
  await waitFor(() => expect(refreshData).toHaveBeenCalledWith('projects', { afterWrite: true }));
});

test('unlinked staff already on another object are transferred with one project', async () => {
  const refreshData = jest.fn().mockResolvedValue(undefined);
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  const unlinked = {
    id: 7, companyId: 2, name: 'Карточка без входа', role: 'мастер', project: 'Сад', status: 'Активен',
  };
  render(<ProjectTeamPanel
    C={{}}
    project={project}
    staff={[...staff, unlinked]}
    companyId={2}
    canManage
    actorRole="директор"
    API="/api"
    refreshData={refreshData}
  />);
  expect(screen.getByRole('option', { name: 'Карточка без входа · сейчас: Сад' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Сотрудник для назначения на объект'), { target: { value: '7' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить в команду' }));
  const assigned = JSON.parse(fetch.mock.calls[0][1].body);
  expect(assigned.assignedProjects).toEqual(['Школа']);
  expect(assigned.systemRole).toBeUndefined();
  await waitFor(() => expect(refreshData).toHaveBeenCalledWith('projects', { afterWrite: true }));
});

const extraMaster = {
  id: 8, companyId: 2, name: 'Новый мастер', role: 'мастер', project: 'Сад', status: 'Активен',
  accessUserId: 58, accessRole: 'мастер', accessActive: true,
  accessAssignedProjects: ['Сад'], accessAssignedPackages: ['Отделка'],
};

function applyAssignmentWrite(rows, url, body) {
  const staffId = Number(String(url).split('/staff/')[1].split('/')[0]);
  return rows.map((row) => {
    if (Number(row.id) !== staffId) return row;
    const assignedProjects = body.assignedProjects || [];
    return {
      ...row,
      project: assignedProjects[0] || '',
      accessAssignedProjects: assignedProjects,
      accessAssignedPackages: body.assignedPackages || row.accessAssignedPackages,
      accessRole: body.systemRole || row.accessRole,
      role: body.systemRole || row.role,
    };
  });
}

function renderManagedPanel({ initialStaff, API = '' } = {}) {
  const refreshCalls = [];
  function Harness() {
    const [rows, setRows] = React.useState(initialStaff);
    const refreshData = async (...args) => {
      refreshCalls.push(args);
      const last = global.fetch.mock.calls.at(-1);
      const body = JSON.parse(last[1].body);
      setRows((current) => applyAssignmentWrite(current, last[0], body));
    };
    return (
      <ProjectTeamPanel
        C={{}}
        project={project}
        staff={rows}
        companyId={2}
        canManage
        actorRole="директор"
        API={API}
        refreshData={refreshData}
      />
    );
  }
  return { refreshCalls, ...render(<Harness />) };
}

test('same-origin API="" still unassigns a member from the object card', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true, assignedProjects: [] }) }));
  const { refreshCalls } = renderManagedPanel({ initialStaff: staff });
  const memberCard = screen.getByLabelText('Роль на объекте — Анна Прораб')
    .closest('[data-testid="project-team-active-member"]');
  fireEvent.click(within(memberCard).getByRole('button', { name: 'Снять с объекта' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/staff/1/assignments', expect.objectContaining({
    method: 'PUT',
    headers: expect.objectContaining({ 'X-Company-Id': '2', 'X-Company-Mode': 'company' }),
  })));
  const payload = JSON.parse(fetch.mock.calls[0][1].body);
  expect(payload.assignedProjects).toEqual([]);
  expect(payload.systemRole).toBe('прораб');
  await waitFor(() => expect(refreshCalls).toEqual([['projects', { afterWrite: true }]]));
  await waitFor(() => expect(within(screen.getByTestId('project-team-active')).queryByText('роль: 🔨 Прораб')).toBeNull());
  expect(screen.getByRole('option', { name: 'Анна Прораб' })).toBeInTheDocument();
});

test('same-origin API="" still adds a staff member to the object team', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  const { refreshCalls } = renderManagedPanel({ initialStaff: [...staff, extraMaster] });
  fireEvent.change(screen.getByLabelText('Сотрудник для назначения на объект'), { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить в команду' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/staff/8/assignments', expect.objectContaining({
    method: 'PUT',
  })));
  const assigned = JSON.parse(fetch.mock.calls[0][1].body);
  expect(assigned.assignedProjects).toEqual(['Сад', 'Школа']);
  await waitFor(() => expect(refreshCalls).toEqual([['projects', { afterWrite: true }]]));
  await waitFor(() => expect(within(screen.getByTestId('project-team-active')).getByText('Новый мастер')).toBeInTheDocument());
  expect(screen.getByLabelText('Сотрудник для назначения на объект')).toHaveValue('');
});

test('same-origin API="" still changes a member role on the object card', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  const { refreshCalls } = renderManagedPanel({ initialStaff: staff });
  fireEvent.change(screen.getByLabelText('Роль на объекте — Анна Прораб'), { target: { value: 'мастер' } });
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/staff/1/assignments', expect.objectContaining({
    method: 'PUT',
  })));
  const payload = JSON.parse(fetch.mock.calls[0][1].body);
  expect(payload.systemRole).toBe('мастер');
  expect(payload.assignedProjects).toEqual(['Школа']);
  await waitFor(() => expect(refreshCalls).toEqual([['projects', { afterWrite: true }]]));
  await waitFor(() => expect(within(screen.getByTestId('project-team-active')).getByText(/роль: .*Мастер/)).toBeInTheDocument());
});

test('overview desktop and mobile keep company isolation and skip name-based role binding', () => {
  const { rerender } = render(<ProjectOverviewTab project={project} ctx={overviewCtx()} />);
  expect(screen.getByRole('region', { name: 'Команда объекта' })).toBeInTheDocument();
  expect(screen.queryByText('Чужой сотрудник')).toBeNull();
  const namesakes = screen.getAllByText('Анна Прораб');
  expect(namesakes).toHaveLength(2);
  expect(screen.getAllByText(/роль:/)).toHaveLength(1);

  rerender(<ProjectOverviewTab project={project} ctx={overviewCtx({ isMobile: true })} />);
  expect(screen.getByRole('region', { name: 'Команда объекта' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Архив (1)' }));
  expect(screen.getByText('Уволенный сотрудник')).toBeInTheDocument();
});
