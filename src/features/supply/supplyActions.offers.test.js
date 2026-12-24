import { createSupplyActions } from './supplyActions';

describe('runCompareKp', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });
  it('shows denied comparison as an error, never as an empty recommendation', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({ detail: 'Нет доступа к заявке' }) }));
    let results = {};
    const setLoading = jest.fn();
    await createSupplyActions({ API: '/api', setCompareLoadingReqId: setLoading,
      setCompareResultByReq: update => { results = update(results); } }).runCompareKp(42);
    expect(results[42]).toEqual({ error: 'Нет доступа к заявке' });
    expect(setLoading).toHaveBeenLastCalledWith(null);
  });
});

describe('selectSupplierOffer', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    global.fetch = jest.fn();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    jest.spyOn(window, 'alert').mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it.each([400, 403, 409, 422])('does not announce approval after HTTP %s', async status => {
    global.fetch.mockResolvedValue({ ok: false, status, json: async () => ({ detail: 'КП отклонено сервером' }) });
    const deps = { API: '/api', notify: jest.fn(), refreshData: jest.fn() };

    await createSupplyActions(deps).selectSupplierOffer(42);

    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('КП отклонено сервером'));
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.refreshData).not.toHaveBeenCalled();
  });

  it('reports an HTTP failure even if the body is not JSON', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 502, json: async () => { throw new SyntaxError('HTML'); } });
    const deps = { API: '/api', notify: jest.fn(), refreshData: jest.fn() };

    await createSupplyActions(deps).selectSupplierOffer(42);

    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('502'));
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('announces approval and refreshes only after a successful response', async () => {
    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 42, status: 'Утверждено' }) });
    const deps = { API: '/api', notify: jest.fn(), refreshData: jest.fn() };

    await createSupplyActions(deps).selectSupplierOffer(42);

    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ action: 'select' });
    expect(deps.notify).toHaveBeenCalledWith('КП утверждено', 'supply');
    expect(deps.refreshData).toHaveBeenCalledTimes(1);
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('treats a repeated approval as the already created order', async () => {
    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 42, status: 'Утверждено', idempotent: true }) });
    const deps = { API: '/api', notify: jest.fn(), refreshData: jest.fn() };

    await expect(createSupplyActions(deps).selectSupplierOffer(42)).resolves.toBe(true);

    expect(deps.notify).toHaveBeenCalledWith('Заказ по этому КП уже создан', 'supply');
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('sends one select while the first choice is still in flight', async () => {
    let finish;
    global.fetch.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const deps = { API: '/api', notify: jest.fn(), refreshData: jest.fn(), offerSelectionRef: { current: new Map() } };
    const actions = createSupplyActions(deps);
    const first = actions.selectSupplierOffer(42);
    const second = actions.selectSupplierOffer(42);
    await Promise.resolve();
    await Promise.resolve();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    finish({ ok: true, status: 200, json: async () => ({ id: 42, status: 'Утверждено' }) });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(deps.refreshData).toHaveBeenCalledTimes(1);
  });
});

describe('scoped quote approval confirmation', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });
  test.each([{ok:true}, {id:99,status:'Утверждено'}, {id:42,status:'Получено'}])('does not claim approval for an unconfirmed response: %j', async result => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn(async () => ({ok:true,status:200,json:async () => result}));
    const deps = {API:'/api', notify:jest.fn(), refreshData:jest.fn()};
    await expect(createSupplyActions(deps).selectSupplierOffer(42, [0])).rejects.toThrow('Сервер не подтвердил выбор КП');
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.refreshData).not.toHaveBeenCalled();
  });
  test('passes a concrete server rejection to the selected-line panel', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn(async () => ({ok:false,status:409,json:async () => ({detail:'Позиция уже заказана'})}));
    await expect(createSupplyActions({API:'/api'}).selectSupplierOffer(42,[0])).rejects.toThrow('Позиция уже заказана');
  });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
