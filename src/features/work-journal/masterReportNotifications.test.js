import { buildPendingMasterReportNotifications, loadAllPendingMasterReports } from './masterReportNotifications';

const report = {
  id: 41,
  companyId: 4,
  projectId: 17,
  project: 'Лицей',
  masterId: 12,
  masterName: 'Иванов',
  description: 'Штукатурка',
  status: 'На проверке',
  date: '2026-12-04',
};

test('a foreman and a director see a new master report in the bell', () => {
  const companyContext = { mode: 'company', selectedCompanyId: 4 };
  const foreman = buildPendingMasterReportNotifications({
    user: { id: 3, role: 'прораб', name: 'Петров', companyId: 4 },
    workJournal: [report],
    companyContext,
  });
  const director = buildPendingMasterReportNotifications({
    user: { id: 1, role: 'директор', name: 'Директор', companyId: 4 },
    workJournal: [report],
    companyContext,
  });
  expect(foreman).toHaveLength(1);
  expect(foreman[0].type).toBe('work');
  expect(foreman[0].recipientUserId).toBe(3);
  expect(foreman[0].text).toContain('Иванов');
  expect(foreman[0].text).toContain('Лицей');
  expect(director).toHaveLength(1);
});

test.each([
  ['прораб', '2026-12-26', '26.12.2026'],
  ['директор', '2027-01-01', '01.01.2027'],
  ['зам_директора', '09.02.2027', '09.02.2027'],
  ['главный_инженер', null, ''],
])('%s sees the report calendar date in the bell (%s)', (role, date, display) => {
  const row = Object.freeze({ ...report, date });
  const notes = buildPendingMasterReportNotifications({
    user: { id: 3, role, companyId: 4 },
    workJournal: [row],
  });
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({
    id: 'master-report:41', type: 'work', recipientUserId: 3, read: false, time: display,
  });
});

test('the master, another company and a named other foreman do not receive it', () => {
  const companyContext = { mode: 'company', selectedCompanyId: 4 };
  expect(buildPendingMasterReportNotifications({
    user: { id: 12, role: 'мастер', name: 'Иванов', companyId: 4 },
    workJournal: [report],
    companyContext,
  })).toEqual([]);
  expect(buildPendingMasterReportNotifications({
    user: { id: 8, role: 'прораб', name: 'Чужой', companyId: 9 },
    workJournal: [report],
    companyContext: { mode: 'company', selectedCompanyId: 9 },
  })).toEqual([]);
  expect(buildPendingMasterReportNotifications({
    user: { id: 5, role: 'прораб', name: 'Сидоров', companyId: 4 },
    workJournal: [{ ...report, responsibleItr: 'Петров' }],
    companyContext,
  })).toEqual([]);
  expect(buildPendingMasterReportNotifications({
    user: { id: 3, role: 'прораб', name: 'Петров', companyId: 4 },
    workJournal: [{ ...report, responsibleItr: 'Петров' }],
    companyContext,
  })).toHaveLength(1);
});

test('the bell loader keeps paging until every pending report is loaded', async () => {
  const loadPage = jest.fn(async ({ status, limit, offset }) => {
    expect(status).toBe('На проверке');
    expect(limit).toBe(2);
    if (offset === 0) return [{ id: 1 }, { id: 2 }];
    if (offset === 2) return [{ id: 3 }];
    return [];
  });
  const rows = await loadAllPendingMasterReports(loadPage, { pageLimit: 2 });
  expect(rows.map(row => row.id)).toEqual([1, 2, 3]);
  expect(loadPage).toHaveBeenCalledTimes(2);
});

test('an accepted report does not stay in the bell', () => {
  expect(buildPendingMasterReportNotifications({
    user: { id: 1, role: 'директор', name: 'Директор', companyId: 4 },
    workJournal: [{ ...report, status: 'Подтверждено' }],
    companyContext: { mode: 'company', selectedCompanyId: 4 },
  })).toEqual([]);
});
