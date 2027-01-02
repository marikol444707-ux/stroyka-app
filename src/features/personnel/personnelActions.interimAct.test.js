import { createPersonnelActions } from './personnelActions';

describe('interim act creation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('includes confirmed work without a room in the act payload', async () => {
    const setNewAct = jest.fn();
    const setShowForm = jest.fn();
    const notify = jest.fn();
    const refreshData = jest.fn().mockResolvedValue(undefined);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 501 }),
    });

    const actions = createPersonnelActions({
      API: '/api',
      ROLE_LABELS: {},
      companyContext: { mode: 'company', selectedCompanyId: 3 },
      contracts: [],
      interimActs: [],
      staff: [{ id: 355, name: 'Иванов Андрей' }],
      newAct: {
        allPeriod: false,
        masterId: 355,
        masterName: 'Иванов Андрей',
        project: 'ЖК «Тихий берег»',
        workPackage: 'Основная',
        periodStart: '2027-01-01',
        periodEnd: '2027-01-31',
      },
      workJournal: [{
        id: 42,
        masterId: 1672,
        masterName: 'Иванов Андрей',
        project: 'ЖК «Тихий берег»',
        workPackage: 'Основная',
        status: 'Подтверждено',
        date: '2027-01-01',
        roomName: 'Без помещения',
        executionTotal: 1250,
      }],
      notify,
      refreshData,
      setNewAct,
      setShowForm,
    });

    await actions.createInterimAct();

    expect(fetch).toHaveBeenCalledWith('/api/interim-acts', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"workJournalIds":[42]'),
    }));
    expect(refreshData).toHaveBeenCalledWith('accounting');
    expect(setShowForm).toHaveBeenCalledWith(false);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('Акт подрядчику создан'),
      'act',
    );
  });
  it('uses the company business date for confirmedAt timestamps', async () => {
    const setNewAct = jest.fn();
    const setShowForm = jest.fn();
    const notify = jest.fn();
    const refreshData = jest.fn().mockResolvedValue(undefined);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 502 }),
    });

    const actions = createPersonnelActions({
      API: '/api',
      ROLE_LABELS: {},
      businessZone: 'Europe/Moscow',
      contracts: [],
      interimActs: [],
      newAct: {
        allPeriod: false,
        masterId: 7,
        masterName: 'Иванов Андрей',
        project: 'ЖК «Тихий берег»',
        workPackage: 'Основная',
        periodStart: '2027-01-01',
        periodEnd: '2027-01-01',
      },
      workJournal: [{
        id: 43,
        masterStaffId: 7,
        masterName: 'Иванов Андрей',
        project: 'ЖК «Тихий берег»',
        workPackage: 'Основная',
        status: 'Подтверждено',
        confirmedAt: '2026-12-31T23:36:00Z',
        executionTotal: 900,
      }],
      notify,
      refreshData,
      setNewAct,
      setShowForm,
    });

    await actions.createInterimAct();

    expect(fetch).toHaveBeenCalledWith('/api/interim-acts', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"workJournalIds":[43]'),
    }));
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.periodStart).toBe('2027-01-01');
    expect(body.periodEnd).toBe('2027-01-01');
  });

  it('uses journal date when confirmedAt timestamp is stale', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 503 }) });
    const actions = createPersonnelActions({
      API: '/api', ROLE_LABELS: {}, businessZone: 'Europe/Moscow', contracts: [], interimActs: [],
      staff: [{ id: 355, name: 'Иванов Андрей' }],
      newAct: { allPeriod: false, masterId: 355, masterName: 'Иванов Андрей', project: 'ЖК «Тихий берег»',
        workPackage: 'Основная', periodStart: '2026-12-01', periodEnd: '2026-12-31' },
      workJournal: [{ id: 44, masterStaffId: 355, masterName: 'Иванов Андрей', project: 'ЖК «Тихий берег»',
        workPackage: 'Основная', status: 'Подтверждено', date: '2026-12-28',
        confirmedAt: '2027-01-01T10:00:00Z', executionTotal: 900 }],
      notify: jest.fn(), refreshData: jest.fn().mockResolvedValue(undefined),
      setNewAct: jest.fn(), setShowForm: jest.fn(),
    });
    await actions.createInterimAct();
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.periodStart).toBe('2026-12-01');
    expect(body.periodEnd).toBe('2026-12-31');
    expect(body.workJournalIds).toEqual([44]);
  });

});
