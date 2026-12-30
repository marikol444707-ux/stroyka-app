import React from 'react';
import { render, screen } from '@testing-library/react';
import ActivityLogPage, { journalRows } from './ActivityLogPage';
import AccountingAuditPanel from './AccountingAuditPanel';
import { activityFeedItems } from './DashboardActivityPanel';

const theme = {
  text: '#111',
  textMuted: '#666',
  textSec: '#333',
  border: '#ddd',
  bgWhite: '#fff',
  accent: '#f97316',
};

const foreignBrowserRow = {
  id: 'local-1',
  user: 'Директор QA-02',
  role: 'директор',
  action: 'Создал проект QA-02',
  time: '01.01.2020, 10:00:00',
};

test('journal shows the company audit log and ignores the shared browser feed', async () => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => [{
      id: 15,
      userName: 'Инженер QA-01',
      userRole: 'главный_инженер',
      action: 'Открыл объект',
      description: 'QA · Штукатурка',
      createdAt: '2026-12-11T09:00:00',
    }],
  }));
  render(
    <ActivityLogPage
      C={theme}
      activityLog={[foreignBrowserRow]}
      auditLog={[{
        id: 9,
        userName: 'Инженер QA-01',
        userRole: 'главный_инженер',
        action: 'Локальная копия не нужна',
        createdAt: '2026-12-11T08:00:00',
      }]}
      roleLabels={{ главный_инженер: 'Гл. инженер' }}
      companyKey="company:2"
    />,
  );
  expect(screen.queryByText(/Директор QA-02/)).toBeNull();
  expect(screen.queryByText(/QA-02/)).toBeNull();
  expect(await screen.findByText(/Открыл объект/)).toBeInTheDocument();
  expect(screen.queryByText(/Директор QA-02/)).toBeNull();
  expect(screen.getByRole('option', { name: 'Инженер QA-01' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'Директор QA-02' })).toBeNull();
});

test('journal translates actions, limits the staff selector and exports the filtered rows', () => {
  render(<ActivityLogPage C={theme} roleLabels={{}} users={[{name:'Сотрудник'}]} auditLog={[
    {id:3,userName:'Бывший',action:'company_data_export',createdAt:'2026-12-01T00:26:00Z'},
    {id:4,userName:'Сотрудник',action:'invite_revoked',createdAt:'2026-12-01T01:12:00Z'},
  ]}/>);
  expect(screen.getByRole('option',{name:'Выгрузка данных компании'})).toHaveValue('company_data_export');
  expect(screen.queryByRole('option',{name:'Бывший'})).toBeNull();
  expect(screen.getByText('03:26:00')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Скачать Excel'})).toBeEnabled();
});

const confirmedAct = Object.freeze({
  id: 12, userName: 'Заказчик', userRole: 'заказчик', projectName: 'Учебный объект',
  action: 'customer_confirm', entityType: 'hidden_works_act', entityId: 34,
  description: '{"revision":"test-version"}', createdAt: '2026-12-30T10:00:00Z',
});

test.each([true, false])('customer confirmation has readable journal text and a stable filter code (mobile %s)', isMobile => {
  const { container } = render(<ActivityLogPage C={theme} isMobile={isMobile} roleLabels={{}} auditLog={[confirmedAct]}/>);
  expect(screen.getByRole('option', { name: 'Подтверждение заказчиком' })).toHaveValue('customer_confirm');
  expect(screen.getByText('Подтверждение заказчиком — Акт скрытых работ')).toBeInTheDocument();
  expect(screen.getByText(/АОСР №34/)).toBeInTheDocument();
  expect(container).not.toHaveTextContent(/revision|test-version|hidden_works_act/);
});

test('the dashboard and accounting show the act confirmation without revision metadata', () => {
  expect(activityFeedItems([confirmedAct])[0].action).toBe('Подтверждение заказчиком — Акт скрытых работ');
  const { container } = render(<AccountingAuditPanel C={theme} auditLog={[confirmedAct]}/>);
  expect(screen.getByText('АОСР №34')).toBeInTheDocument();
  expect(screen.getByText('Акт скрытых работ')).toBeInTheDocument();
  expect(container).not.toHaveTextContent(/revision|test-version|hidden_works_act/);
});

test('act presentation leaves the source, other entities and other decisions intact', () => {
  const rows = journalRows([
    confirmedAct,
    { ...confirmedAct, id: 13, description: 'legacy' },
    { ...confirmedAct, id: 14, entityType: 'other', description: 'Другая запись' },
    { ...confirmedAct, id: 15, action: 'customer_decision', description: '{"decision":"approve"}' },
  ]);
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 12, action: 'customer_confirm', description: 'Акт скрытых работ' }),
    expect.objectContaining({ id: 13, description: 'Акт скрытых работ' }),
    expect.objectContaining({ id: 14, description: 'Другая запись' }),
    expect.objectContaining({ id: 15, description: 'Заказчик согласовал допработу' }),
  ]));
  expect(confirmedAct.description).toBe('{"revision":"test-version"}');
});
