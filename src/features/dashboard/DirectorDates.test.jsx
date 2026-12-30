import React from 'react';
import {readFileSync} from 'fs';
import path from 'path';
import {act, fireEvent, render, screen} from '@testing-library/react';
import DashboardDirectorAiPanel from '../../components/DashboardDirectorAiPanel';
import DashboardProductionSummaryPanel from '../../components/DashboardProductionSummaryPanel';
import DashboardPage from './DashboardPage';
import {useAppMainState} from '../app-shell/useAppMainState';
import {CompanyTimeZone} from '../../utils/moscowTime';

test.each(['директор', 'зам_директора'])('даты контроля и отчёта синхронны без перехода к актам — %s', role => {
  const navigate = jest.fn();
  const build = jest.fn();
  function Panels() {
    const [dailyReportDate, setDailyReportDate] = React.useState('2026-04-21');
    const props = {dailyReportDate, setDailyReportDate};
    return <>
      <DashboardDirectorAiPanel isLeadership {...props}/>
      <DashboardProductionSummaryPanel user={{role}} setActivePage={navigate}
        buildDailyObjectReportContent={build} {...props}/>
    </>;
  }
  render(<Panels/>);
  const control = screen.getByLabelText(/^Дата контроля/);
  const report = screen.getByLabelText(/^Дата отчёта/);
  fireEvent.change(control, {target: {value: '2026-04-22'}});
  expect(report).toHaveValue('2026-04-22');
  fireEvent.click(report);
  fireEvent.change(report, {target: {value: '2026-04-23'}});
  expect(control).toHaveValue('2026-04-23');
  expect(build).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Ежедневный отчёт'}));
  expect(build).toHaveBeenCalledWith('2026-04-23');
  expect(navigate).not.toHaveBeenCalled();
});

test('внутренняя кнопка календаря сохраняет рамку поля на тёмной панели', () => {
  // The native date picker lives in the browser shadow tree, outside JSDOM.
  const css = readFileSync(path.join(__dirname, 'directorDay.css'), 'utf8');
  expect(css).toMatch(/\.director-day \.day-secondary input\[type="date"\]:focus-within\s*\{[^}]*outline:\s*3px solid/);
});

jest.mock('../../app/lazyComponents', () => ({
  DashboardDirectorAiPanel: jest.requireActual('../../components/DashboardDirectorAiPanel').default,
  DashboardProductionSummaryPanel: jest.requireActual('../../components/DashboardProductionSummaryPanel').default,
  DashboardActivityPanel: () => null,
  DashboardSupplyPanel: () => null,
}));

describe('календарь руководителя', () => {
  const build = jest.fn();
  function Home({zone = 'Europe/Moscow', scope = 'one'}) {
    const user = {role: 'директор', id: 7};
    const {dailyReportDate, setDailyReportDate} = useAppMainState(scope, user);
    const workJournal = [
      {status: 'Подтверждено', date: '2026-12-31', masterName: 'Мастер декабря', total: 12000},
      {status: 'Подтверждено', date: '2027-01-01', masterName: 'Мастер января', total: 34000},
    ];
    return <CompanyTimeZone.Provider value={zone}>
      <DashboardPage ui={{C: {}}} data={{user, dailyReportDate, initialDataLoaded: true, workJournal}}
        actions={{setDailyReportDate, buildDailyObjectReportContent: build}}/>
    </CompanyTimeZone.Provider>;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-31T21:15:00Z'));
    build.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  test('с начала московских суток обе даты, выработка и оба предпросмотра относятся к новому дню', () => {
    render(<Home/>);
    expect(screen.getByLabelText(/^Дата контроля/)).toHaveValue('2027-01-01');
    expect(screen.getByLabelText(/^Дата отчёта/)).toHaveValue('2027-01-01');
    expect(screen.getByText('Мастер января')).toBeVisible();
    expect(screen.queryByText('Мастер декабря')).toBeNull();
    expect(screen.getByText('12 тыс ₽')).toBeVisible();
    expect(screen.getByText('34 тыс ₽')).toBeVisible();
    const buttons = screen.getAllByRole('button', {name: /^Ежедневный отчёт/});
    expect(buttons).toHaveLength(2);
    buttons.forEach(button => fireEvent.click(button));
    expect(build.mock.calls).toEqual([['2027-01-01'], ['2027-01-01']]);
  });

  test('обновляет день в открытой вкладке, сохраняя ручной выбор только в текущей компании', () => {
    jest.setSystemTime(new Date('2026-12-31T20:59:55Z'));
    const {rerender} = render(<Home/>);
    const control = screen.getByLabelText(/^Дата контроля/);
    expect(control).toHaveValue('2026-12-31');
    act(() => jest.advanceTimersByTime(30000));
    expect(control).toHaveValue('2027-01-01');
    fireEvent.change(control, {target: {value: '2026-12-15'}});
    jest.setSystemTime(new Date('2027-01-01T21:01:00Z'));
    fireEvent.focus(window);
    expect(screen.getByLabelText(/^Дата отчёта/)).toHaveValue('2026-12-15');
    rerender(<Home scope="two"/>);
    expect(control).toHaveValue('2027-01-02');
  });

  test('после уточнения часового пояса действует календарь компании', () => {
    jest.setSystemTime(new Date('2026-12-31T19:30:00Z'));
    const {rerender} = render(<Home/>);
    expect(screen.getByLabelText(/^Дата контроля/)).toHaveValue('2026-12-31');
    rerender(<Home zone="Asia/Yekaterinburg"/>);
    expect(screen.getByLabelText(/^Дата отчёта/)).toHaveValue('2027-01-01');
    expect(screen.getByText('Мастер января')).toBeVisible();
  });
});
