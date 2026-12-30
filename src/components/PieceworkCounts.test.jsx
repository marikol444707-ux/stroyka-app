import React from 'react';
import { render, screen } from '@testing-library/react';
import MasterHistoryPage from './MasterHistoryPage';
import PersonnelPage from './PersonnelPage';

const row = { companyId: 2, staffId: 4, date: '2026-12-30', total: 100, quantity: 1, unit: 'шт' };
const act = { companyId: 2, masterId: 4, periodEnd: row.date, status: 'Подписан', totalAmount: 325 };

function openPiecework(count, acts = []) {
  const journal = Array.from({ length: count }, (_, i) => ({ ...row, id: i + 1, workJournalId: i + 1 }));
  render(<PersonnelPage C={{}} currentUser={{ role: 'директор' }} personnelTab="piecework"
    companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role: 'директор' } }}
    matchSearch={() => true} staff={[{ id: 4, companyId: 2, name: 'Исполнитель' }]}
    interimActs={acts} piecework={[...journal, { ...row, companyId: 8 }, { ...row, staffId: 99 }]} />);
}

test.each([[1, '1 работа'], [3, '3 работы'], [5, '5 работ'], [11, '11 работ'], [21, '21 работа']])(
  'сдельные по журналу — %i', (count, label) => {
    openPiecework(count);
    expect(screen.getByText(label)).toBeInTheDocument();
  },
);

test('акт с несколькими строками журнала учитывается в подписи один раз', () => {
  openPiecework(2, [{ ...act, id: 9, workJournalIds: [1, 2] }]);
  expect(screen.getByText('1 акт')).toBeInTheDocument();
  expect(screen.getByText(/325,00/)).toBeInTheDocument();
});

test('смешанные начисления отделяют акты от работ без изменения суммы', () => {
  openPiecework(3, [{ ...act, id: 9, workJournalIds: [1] }, { ...act, id: 10, workJournalIds: [2] }]);
  expect(screen.getByText('2 акта · 1 работа')).toBeInTheDocument();
  expect(screen.getByText(/750,00/)).toBeInTheDocument();
});

test.each([[1, 1, '1 работа · 1 объект'], [4, 2, '4 работы · 2 объекта'], [12, 5, '12 работ · 5 объектов'],
  [21, 11, '21 работа · 11 объектов']])('в истории %i работ, %i объектов после поиска', (count, sites, label) => {
  const rows = Array.from({ length: count }, (_, i) => ({ ...row, id: i + 1, project: 'Цех ' + (i % sites) }));
  render(<MasterHistoryPage C={{}} user={{ id: 4 }} listSearch="Цех"
    matchSearch={(query, description, project) => project.includes(query)}
    myJournal={[...rows, { ...row, id: 70, project: 'Гараж' }]} />);
  expect(screen.getByText(label)).toBeInTheDocument();
});
