import React from 'react';
import {fireEvent, render, renderHook, screen} from '@testing-library/react';
import {ROLES} from '../../constants/roles';
import AppHeaderBar from '../../components/AppHeaderBar';
import {useAppNavigationRuntime} from './appNavigationRuntime';

const user = {id: 7, role: 'кладовщик', companyId: 3};
const data = {
  projects: Array.from({length: 8}, (_, i) => ({id: i + 1, name: 'Цех ' + i, companyId: 3})),
  aiTasks: [{id: 15, title: 'Цех — приёмка', companyId: 3}],
  clients: [{id: 10, name: 'Цех — клиент', companyId: 3}],
  materials: [{id: 11, name: 'Цех — трубы', companyId: 3}, {id: 12, name: 'Цех — краска', companyId: 5}],
  tools: [{id: 13, name: 'Цех — пила', companyId: 3}],
};

test.each([
  ['кладовщик', ['assignment', 'material', 'tool']],
  ['снабженец', ['assignment', 'material', 'tool']],
  ['бухгалтер', ['assignment']],
  ['директор', Array(8).fill('project')],
])('%s — лимит в восемь совпадений применяется после отбора открываемых разделов', (role, types) => {
  const {result} = renderHook(() => useAppNavigationRuntime({
    ROLES, data, state: {user: {...user, role}, globalSearch: 'цех'},
  }));
  expect(result.current.searchResults.map(row => row.recordType)).toEqual(types);
  expect(result.current.searchResults.every(row => result.current.canAccess(row.page))).toBe(true);
});

test('поиск в шапке учитывает доступность перехода и после ответа компании', async () => {
  const original = global.fetch;
  const task = {id: 41, page: 'assignments', title: 'Цех — осмотр', recordType: 'assignment'};
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => [
    {id: 5, page: 'projects', title: 'Цех — объект'}, task,
  ]});
  const navigateTo = jest.fn();
  try {
    const {result} = renderHook(() => useAppNavigationRuntime({ROLES, state: {user}}));
    render(<AppHeaderBar API="/api" user={user} activePage="warehouse" globalSearch="цех"
      showSearch canAccess={result.current.canAccess} navigateTo={navigateTo}
      companyContext={{mode: 'company', selectedCompanyId: 3, selectedCompany: {role: user.role}}} />);
    const item = await screen.findByText(task.title);
    expect(screen.queryByText('Цех — объект')).toBeNull();
    fireEvent.click(item);
    expect(navigateTo).toHaveBeenCalledWith('assignments', task);
  } finally {
    global.fetch = original;
  }
});

test('возврат в поиск до закрытия старой выдачи не сбрасывает новый запрос', () => {
  jest.useFakeTimers();
  const toggle = jest.fn();
  try {
    const {unmount} = render(<AppHeaderBar user={user} activePage="warehouse" globalSearch=""
      setShowSearch={toggle} />);
    const input = screen.getByPlaceholderText('Поиск...');
    fireEvent.focus(input);
    fireEvent.blur(input);
    fireEvent.focus(input);
    fireEvent.change(input, {target: {value: 'цех'}});
    jest.advanceTimersByTime(250);
    expect(toggle).toHaveBeenLastCalledWith(true);
    fireEvent.blur(input);
    jest.advanceTimersByTime(250);
    expect(toggle).toHaveBeenLastCalledWith(false);
    toggle.mockClear();
    fireEvent.focus(input);
    fireEvent.blur(input);
    unmount();
    jest.advanceTimersByTime(250);
    expect(toggle).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
