import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RecordFocus } from '../features/navigation/RecordFocus';
import { buildPendingMasterReportNotifications } from '../features/work-journal/masterReportNotifications';
import { reportForNotice, openReportNotice } from '../features/work-journal/reportNotice';
import ProjectWorkJournalPanel from './ProjectWorkJournalPanel';
import NotificationsDropdown from './NotificationsDropdown';
import { notificationPageForType } from '../utils/notificationUtils';

const user = { id: 3, companyId: 5, role: 'прораб', name: 'Руководитель' };
const companyContext = { mode: 'company', selectedCompanyId: 5 };
const project = { id: 9, companyId: 5, name: 'Участок' };
const report = { id: 71, companyId: 5, projectId: 9, project: 'Участок', masterName: 'Мастер',
  date: '2026-12-25', status: 'На проверке', description: 'Монтаж', quantity: 1, unit: 'шт' };
const notifications = buildPendingMasterReportNotifications({ user, companyContext, workJournal: [report] });
const data = { user, companyContext, notifications, projects: [project], rows: [report] };
const resolve = id => reportForNotice(id, data);

test('the current report determines the project, not the fields copied into the bell', () => {
  const state = { setExpandedProject: jest.fn(), setActiveTabGroup: jest.fn(),
    setActiveProjectTab: jest.fn(), setListSearch: jest.fn() };
  const focus = jest.fn();
  expect(openReportNotice({ ...notifications[0], projectId: 123 }, resolve, user, state, focus)).toBe(true);
  expect(state.setExpandedProject).toHaveBeenCalledWith(9);
  expect(state.setActiveTabGroup).toHaveBeenCalledWith('work');
  expect(state.setActiveProjectTab).toHaveBeenCalledWith('Производство работ');
  expect(state.setListSearch).toHaveBeenCalledWith('');
  expect(focus).toHaveBeenCalledWith({ recordType: 'master_report', id: 'master-report:71',
    projectId: 9, userId: 3, companyId: 5 });
  expect(openReportNotice({ ...notifications[0], recipientUserId: 8 }, resolve, user, state, focus)).toBe(false);
  expect(focus).toHaveBeenCalledTimes(1);
});

test.each([
  { companyContext: { mode: 'all_companies' } },
  { companyContext: { ...companyContext, selectedCompanyId: 7 } },
  { user: { ...user, id: 11 } },
  { user: { ...user, assignedProjects: ['Иной объект'] } },
  { notifications: [] },
  { rows: [{ ...report, status: 'Подтверждено' }] },
  { projects: [{ ...project, companyId: 6 }] },
  { projects: [{ ...project, archived: true }] },
  { rows: [{ ...report, projectId: null }], projects: [project, { ...project, id: 10 }] },
])('ignores stale or unscoped report targets %#', patch => {
  expect(reportForNotice(notifications[0].id, { ...data, ...patch })).toBeNull();
});

function Flow({ onChange, current = true }) {
  const focus = React.useState(null);
  const [show, setShow] = React.useState(true);
  const [opened, setOpened] = React.useState(false);
  const state = { setExpandedProject: () => setOpened(true), setActiveProjectTab: () => {},
    setActiveTabGroup: () => {}, setListSearch: () => {} };
  return <RecordFocus.Provider value={focus}>
    <NotificationsDropdown C={{}} notifications={[]} user={user} showNotifications={show}
      myNotifications={notifications} setShowNotifications={setShow} getNotifPage={notificationPageForType}
      navigateTo={(page, n) => page === 'projects' && openReportNotice(n, resolve, user, state, focus[1])}/>
    {opened && <ProjectWorkJournalPanel project={project} projects={[project]} C={{}} user={user}
      companyContext={companyContext} matchSearch={() => true} listSearch="" canConfirm
      setShowNotifications={setShow} resolveReportNotice={current ? resolve : () => null}
      openConfirmModal={onChange} setRejectingEntry={onChange} setEditingJournal={onChange}
      workJournal={[{ ...report, id: 77, description: 'Другая запись' }]}/>}
  </RecordFocus.Provider>;
}

test('a report outside the loaded page opens without a write and returns to the original notification', () => {
  const change = jest.fn();
  render(<Flow onChange={change}/>);
  fireEvent.click(screen.getByRole('button', { name: /сдал отчёт/ }));
  expect(screen.getByRole('heading', { name: 'Отчёт из уведомления' })).toHaveFocus();
  expect(screen.getByText('Монтаж')).toBeInTheDocument();
  expect(screen.queryByText('Другая запись')).toBeNull();
  expect(screen.getByRole('button', { name: 'Принять' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'К уведомлениям' }));
  expect(screen.getByRole('button', { name: /сдал отчёт/ })).toHaveFocus();
  expect(change).not.toHaveBeenCalled();
});

test('a report removed from the queue disappears and the full journal remains accessible', () => {
  const { rerender } = render(<Flow/>);
  fireEvent.click(screen.getByRole('button', { name: /сдал отчёт/ }));
  rerender(<Flow current={false}/>);
  expect(screen.getByRole('status')).toHaveTextContent('Отчёта нет');
  expect(screen.queryByText('Монтаж')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь журнал' }));
  expect(screen.getByText('Другая запись')).toBeInTheDocument();
});
