import React from 'react';
import {readFileSync} from 'fs';
import path from 'path';
import {fireEvent, render, screen} from '@testing-library/react';
import DashboardDirectorAiPanel from '../../components/DashboardDirectorAiPanel';
import DashboardProductionSummaryPanel from '../../components/DashboardProductionSummaryPanel';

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
