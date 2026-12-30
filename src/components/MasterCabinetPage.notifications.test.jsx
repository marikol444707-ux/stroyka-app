import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createNotificationActions } from '../features/notifications/notificationActions';
import MasterCabinetPage from './MasterCabinetPage';

const project = { id: 11, companyId: 3, name: 'Учебный объект' };
const change = {
  companyId: 3, projectId: 11, projectName: project.name, addedBy: 'Иван', addedByRole: 'мастер',
  id: 105, description: 'Дополнительный монтаж', status: 'Отклонено', quantity: 32, unit: 'шт',
  price: 18765, total: 600480, notes: 'Служебная пометка',
};
const navigateTo = jest.fn();

function Cabinet({ role = 'мастер', companyId = 3, membership = {}, projects = [project], changes = [change], initial = [] }) {
  const user = { id: 9, name: 'Иван', role, companyId: 3, assignedProjects: [project.name] };
  const selectedCompany = { companyId, role, ...membership };
  const [showNotifications, setShowNotifications] = React.useState(true);
  const [notifications, setNotifications] = React.useState(initial);
  const actions = createNotificationActions({
    user: { ...user, companyId, role: selectedCompany.role }, projects, notifications, setNotifications, setShowNotifications, unexpectedWorksList: changes,
  });
  return <MasterCabinetPage
    API="/api" activePage="works" C={{}} ROLE_LABELS={{}} SURFACES={[]}
    user={user} companyContext={{ mode: 'company', selectedCompanyId: companyId, selectedCompany }}
    projects={projects} masterProjectId={companyId === 4 ? '22' : '11'} estimatesList={[]} brigadeContractItems={[]}
    contracts={[]} brigadeContracts={[]} piecework={[]} materialTransfers={[]} pricelistItems={[]}
    interimActs={[]} rooms={[]} tools={[]} workJournal={[]} selectedWorks={{}} estimateDoneDrafts={{}}
    estimateWorkParams={{}} estimateWorkMaterials={{}} unexpectedWorksList={changes}
    notifications={notifications} setNotifications={setNotifications} showNotifications={showNotifications}
    setShowNotifications={setShowNotifications} navigateTo={navigateTo} {...actions}
    unreadNotifications={actions.myNotifications(notifications).filter(row => !row.read).length}
  />;
}

afterEach(() => {
  localStorage.clear();
  navigateTo.mockClear();
});

test.each(['мастер', 'бригадир', 'субподрядчик'])('%s opens the exact decision beyond the first four and returns', role => {
  const changes = Array.from({ length: 6 }, (_, i) => ({
    ...change, id: 100 + i, description: 'Монтаж ' + i, quantity: 27 + i, addedByRole: role,
  }));
  render(<Cabinet role={role} changes={changes} />);
  fireEvent.click(screen.getByRole('button', { name: '+ Допработа' }));
  const draft = screen.getByPlaceholderText('Что нужно выполнить');
  fireEvent.change(draft, { target: { value: 'Неотправленная работа' } });
  fireEvent.click(screen.getByRole('button', { name: /Допработа.*Монтаж 5/ }));
  const card = screen.getByRole('region', { name: 'Изменение к смете' });
  expect(card).toHaveTextContent('Монтаж 5');
  expect(card).toHaveTextContent('Отклонено');
  expect(card).toHaveTextContent('32 шт');
  expect(card).not.toHaveTextContent(/18765|600480|Служебная|Монтаж 0/);
  const back = within(card).getByRole('button', { name: 'К уведомлениям' });
  expect(back).toHaveFocus();
  fireEvent.click(back);
  const row = screen.getByRole('button', { name: /Допработа.*Монтаж 5/ });
  expect(row).toHaveFocus();
  expect(screen.getByRole('button', { name: /непрочитанных: 5/ })).toBeInTheDocument();
  fireEvent.click(row);
  fireEvent.keyDown(screen.getByRole('button', { name: 'К уведомлениям' }), { key: 'Escape' });
  expect(screen.getByRole('button', { name: /Допработа.*Монтаж 5/ })).toHaveFocus();
  expect(screen.getByPlaceholderText('Что нужно выполнить')).toHaveValue('Неотправленная работа');
  expect(navigateTo).not.toHaveBeenCalled();
});

test('a changed company, project or decision invalidates the open detail', () => {
  const { rerender } = render(<Cabinet />);
  for (const props of [
    { companyId: 4 }, { projects: [{ ...project, id: 88 }] }, { projects: [{ ...project, archived: true }] },
    { changes: [{ ...change, status: 'Ожидает согласования' }] }, { role: 'бригадир' }, { changes: [] },
  ]) {
    fireEvent.click(screen.getByRole('button', { name: /Допработа.*монтаж/ }));
    expect(screen.getByRole('region', { name: 'Изменение к смете' })).toBeInTheDocument();
    rerender(<Cabinet {...props} />);
    expect(screen.queryByRole('region', { name: 'Изменение к смете' })).toBeNull();
    rerender(<Cabinet />);
    expect(screen.queryByRole('region', { name: 'Изменение к смете' })).toBeNull();
  }
});

test('a stored notification cannot open another author’s change, ordinary routing stays intact', () => {
  const note = { id: 'unexpected:3:105:Отклонено', type: 'unexpected', text: 'Старая запись', recipientUserId: 9, projectId: 11 };
  render(<Cabinet changes={[{ ...change, addedBy: 'Другой автор' }]} initial={[note]} />);
  fireEvent.click(screen.getByRole('button', { name: /Старая запись/ }));
  expect(screen.queryByRole('region', { name: 'Изменение к смете' })).toBeNull();
  expect(navigateTo).toHaveBeenCalledWith('projects', expect.objectContaining({ id: note.id }));
});

test('the selected company and its worker role determine the decision, even with a different home company', () => {
  const other = { ...project, companyId: 4, id: 22 };
  const second = { ...change, id: 106, companyId: 4, projectId: 22, addedByRole: 'бригадир', quantity: 17 };
  const view = membership => <Cabinet companyId={4} membership={{ role: 'бригадир', ...membership }}
    projects={[project, other]} changes={[change, second]} />;
  const { rerender } = render(view({}));
  fireEvent.click(screen.getByRole('button', { name: /Допработа.*монтаж/ }));
  expect(screen.getByRole('region', { name: 'Изменение к смете' })).toHaveTextContent('17 шт');
  expect(navigateTo).not.toHaveBeenCalled();
  rerender(view({ active: false }));
  expect(screen.queryByRole('region', { name: 'Изменение к смете' })).toBeNull();
});

test.each([{ companyId: 4 }, { companyActive: false }, { active: false }, { role: 'прораб' }])(
  'stale or non-worker membership cannot expose the detail (%j)', membership => {
    render(<Cabinet membership={membership} initial={[
      { id: 'unexpected:3:105:Отклонено', type: 'unexpected', recipientUserId: 9, projectId: 11, text: 'Допработа' },
    ]} />);
    fireEvent.click(screen.getByRole('button', { name: /^Допработа/ }));
    expect(screen.queryByRole('region', { name: 'Изменение к смете' })).toBeNull();
  },
);
