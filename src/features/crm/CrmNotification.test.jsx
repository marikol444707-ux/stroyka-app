import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CRM_STAGES } from '../../constants/catalogs';
import * as ui from '../../constants/uiTheme';
import AppHeaderBar from '../../components/AppHeaderBar';
import AppSecondaryPages from '../../components/AppSecondaryPages';
import { RecordFocus } from '../navigation/RecordFocus';
import { createNotificationActions } from '../notifications/notificationActions';
jest.mock('../../app/lazyComponents', () => ({CrmPage: require('./CrmPage').default}));

const a = { id: 25, companyId: 3, name: 'Монтаж А', stage: 'Новый' };
const b = { ...a, id: 26, name: 'Монтаж Б' };
const openPage = jest.fn();
const original = global.fetch;
beforeEach(() => { global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) })); });
afterEach(() => {
  global.fetch = original;
  localStorage.clear();
  openPage.mockClear();
});

function Cabinet({ role = 'менеджер_crm', companyId = 3, leads = [a, b], initial = 'crm', draft = false, allowed = true }) {
  const user = { id: 7, role, companyId: 3 };
  const companyContext = { mode: 'company', selectedCompanyId: companyId, selectedCompany: { companyId, role } };
  const focus = React.useState(null);
  const [activePage, setPage] = React.useState(initial);
  const [editingItem, setEditingItem] = React.useState(null);
  const [newLead, setNewLead] = React.useState(draft ? { name: 'Черновик' } : {});
  const [showForm, setShowForm] = React.useState(draft);
  const [notifications, setNotifications] = React.useState([]);
  const [showNotifications, setShowNotifications] = React.useState(true);
  const canAccess = page => allowed && page === 'crm';
  const notes = createNotificationActions({ user, leads: [a, b], notifications, setNotifications, setShowNotifications });
  return <RecordFocus.Provider value={focus}>
    <AppHeaderBar {...ui} {...notes} {...{ activePage, user, companyContext, canAccess, notifications,
      setNotifications, showNotifications, setShowNotifications }}
      navigateTo={page => { openPage(page); setShowForm(false); setPage(page); }} />
    <AppSecondaryPages activePage={activePage} ui={{ ...ui, API: '/api' }} constants={{ CRM_STAGES }}
      state={{ user, companyContext, leads, newLead, showForm, editingItem }}
      actions={{ canAccess, setNewLead, setEditingItem, setShowForm }} />
  </RecordFocus.Provider>;
}

const open = () => fireEvent.click(screen.getByRole('button', { name: /Новый лид.*Монтаж Б/ }));
const field = () => screen.getByPlaceholderText('Имя / компания *');
const details = () => global.fetch.mock.calls.filter(([url]) => url.includes('/details'));

test.each(['менеджер_crm', 'директор', 'зам_директора'])('%s opens only the chosen lead and returns to the filtered list', async role => {
  render(<Cabinet role={role} />);
  fireEvent.change(screen.getByLabelText('Поиск заявок'), { target: { value: 'Монтаж А' } });
  open();
  await waitFor(() => expect(details()).toEqual([['/api/crm/leads/26/details']]));
  expect(field()).toHaveValue('Монтаж Б');
  expect(screen.getByRole('region', { name: 'Карточка заявки' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  expect(screen.getByRole('button', { name: 'Обращения' })).toHaveFocus();
  expect(screen.getByDisplayValue('Монтаж А')).toBeInTheDocument();
});

test('waits for the current company list when opened from another section', async () => {
  const { rerender } = render(<Cabinet initial="none" leads={[]} />);
  open();
  expect(openPage).toHaveBeenCalledWith('crm');
  expect(details()).toEqual([]);
  rerender(<Cabinet leads={[a, b]} />);
  await waitFor(() => expect(details()).toEqual([['/api/crm/leads/26/details']]));
});

test('does not reset an open draft and allows cancelling the pending transition', () => {
  render(<Cabinet draft />);
  open();
  expect(openPage).not.toHaveBeenCalled();
  expect(field()).toHaveValue('Черновик');
  fireEvent.click(screen.getByRole('button', { name: 'Отменить переход' }));
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  expect(details()).toEqual([]);
});

test('changing the company drops the pending target even when switching back', () => {
  const { rerender } = render(<Cabinet leads={[]} />);
  open();
  rerender(<Cabinet companyId={5} leads={[{ ...b, companyId: 5 }]} />);
  rerender(<Cabinet />);
  expect(details()).toEqual([]);
});

test.each([{ allowed: false }, { leads: [{ ...b, companyId: 7 }] }, { leads: [{ ...b, stage: 'Отказ' }] }])(
  'ignores an unavailable notification target %j', props => {
    render(<Cabinet {...props} />);
    open();
    expect(details()).toEqual([]);
    expect(openPage).not.toHaveBeenCalled();
  },
);

test('reopening the same notice keeps unsaved edits and does not reload details', async () => {
  render(<Cabinet />);
  open();
  await waitFor(() => expect(details()).toHaveLength(1));
  fireEvent.change(field(), { target: { value: 'Несохранённое имя' } });
  fireEvent.click(screen.getByRole('button', { name: /^Уведомления/ }));
  open();
  expect(field()).toHaveValue('Несохранённое имя');
  expect(screen.queryByRole('button', { name: 'Отменить переход' })).toBeNull();
  expect(details()).toHaveLength(1);
});

test('opens the selected lead only after the previous editor is closed', async () => {
  render(<Cabinet draft />);
  open();
  expect(field()).toHaveValue('Черновик');
  expect(details()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  await waitFor(() => expect(details()).toEqual([['/api/crm/leads/26/details']]));
  expect(field()).toHaveValue('Монтаж Б');
});
