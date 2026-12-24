import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
