import { act, renderHook } from '@testing-library/react';
import { createSupplyActions } from './supplyActions';
import { useSupplyWorkflowState } from './useSupplyWorkflowState';
import { buildAppActionGroups } from '../app-shell/buildAppActionGroups';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const response = (body, ok = true) => ({ ok, status: ok ? 200 : 409, json: async () => body });
const context = (overrides = {}) => ({
  API: '/api', companyContext: { mode: 'company', selectedCompanyId: 4 },
  user: { id: 7, name: 'Директор', role: 'директор' },
  getProjectWorkPackageOptions: () => [],
  projects: [{ id: 12, companyId: 4, name: 'Лицей' }],
  newRequest: { project: 'Лицей', items: [{ materialName: 'Труба', quantity: 10 }], selectedSuppliers: [] },
  newSupplyReq: { project: 'Лицей', items: [{ materialName: 'Труба', quantity: 10 }] },
  notify: jest.fn(), refreshData: jest.fn().mockResolvedValue(),
  setNewRequest: jest.fn(), setShowForm: jest.fn(),
  setNewSupplyReq: jest.fn(), setShowSupplyForm: jest.fn(),
  supplyRequestCreationRef: { current: false },
  ...overrides,
});

describe('request creation in-flight protection', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    global.fetch = jest.fn();
    jest.spyOn(window, 'alert').mockImplementation(() => {});
  });
  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

  it.each([
    ['conflict', () => response({detail: 'Статус изменился'}, false)],
    ['error', () => response({error: 'Нет доступа'})],
    ['different request', () => response({id: 72, status: 'Отклонена'})],
    ['different status', () => response({id: 71, status: 'Утверждена'})],
    ['lost response', () => Promise.reject(new Error('offline'))],
    ['no confirmation', () => response(null)],
  ])('keeps the rejection reason and never reports success on %s', async (_, result) => {
    global.fetch.mockImplementationOnce(result);
    const deps = context({supplyRejectReason: 'Проверить объём', setSupplyRejectId: jest.fn(),
      setSupplyRejectReason: jest.fn()});
    await expect(createSupplyActions(deps).rejectSupply(71)).resolves.toBe(false);
    expect(window.alert).toHaveBeenCalledTimes(1);
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.setSupplyRejectReason).not.toHaveBeenCalled();
    expect(deps.setSupplyRejectId).not.toHaveBeenCalled();
  });

  it('closes the form once the server confirms this exact rejection', async () => {
    global.fetch.mockResolvedValueOnce(response({id: 71, status: 'Отклонена'}));
    const deps = context({supplyRejectReason: 'Проверить объём', setSupplyRejectId: jest.fn(),
      setSupplyRejectReason: jest.fn()});
    await expect(createSupplyActions(deps).rejectSupply(71)).resolves.toBe(true);
    expect(deps.setSupplyRejectReason).toHaveBeenCalledWith('');
    expect(deps.setSupplyRejectId).toHaveBeenCalledWith(null);
    expect(deps.notify).toHaveBeenCalledWith('Заявка отклонена', 'supply');
    expect(deps.refreshData).toHaveBeenCalledTimes(1);
  });

  it.each(['saveRequest', 'createSupplyReq'])('sends one POST during concurrent %s calls and factory recreation', async method => {
    const pending = deferred();
    global.fetch.mockReturnValue(pending.promise);
    const deps = context();
    const first = createSupplyActions(deps)[method]();
    const second = createSupplyActions(deps)[method]();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(deps.supplyRequestCreationRef.current).toBe(true);
    pending.resolve(response({ id: 31, status: 'Новая' }));
    await Promise.all([first, second]);
    expect(deps.supplyRequestCreationRef.current).toBe(false);
    expect(deps.refreshData).toHaveBeenCalledTimes(1);
    expect(deps.refreshData).toHaveBeenCalledWith("supply");
  });

  it('sends the explicit delivery address with a new supplier request', async () => {
    const deps = context({
      newRequest: {
        project: 'Лицей', deliveryAddress: 'г. Кисловодск, ул. Школьная, 4',
        items: [{ materialName: 'Труба', quantity: 10 }], selectedSuppliers: [],
      },
    });
    global.fetch.mockResolvedValue(response({ id: 31, status: 'Новая' }));

    await createSupplyActions(deps).saveRequest();

    const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(payload.deliveryAddress).toBe('г. Кисловодск, ул. Школьная, 4');
    expect(payload.projectId).toBe(12);
    expect(payload.companyId).toBe(4);
  });

  it.each(['saveRequest', 'createSupplyReq'])('sends exact project and company identity from %s', async method => {
    const deps = context();
    global.fetch.mockResolvedValue(response({ id: 31, status: 'Новая' }));
    await createSupplyActions(deps)[method]();
    const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(payload).toEqual(expect.objectContaining({ companyId: 4, projectId: 12, project: 'Лицей' }));
  });

  it.each(['saveRequest', 'createSupplyReq'])('does not create through ambiguous project name in %s', async method => {
    const deps = context({ projects: [
      { id: 12, companyId: 4, name: 'Лицей' },
      { id: 13, companyId: 4, name: 'Лицей' },
    ] });
    await createSupplyActions(deps)[method]();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('несколько объектов'));
  });

  it('shares the same guard across both request forms, but not independent app instances', async () => {
    const pending = deferred();
    global.fetch.mockReturnValue(pending.promise);
    const deps = context();
    const first = createSupplyActions(deps).saveRequest();
    const duplicate = createSupplyActions(deps).createSupplyReq();
    const independent = createSupplyActions(context()).createSupplyReq();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    pending.resolve(response({ id: 31, status: 'Новая' }));
    await Promise.all([first, duplicate, independent]);
  });

  it('keeps the guard stable across workflow hook rerenders', async () => {
    const { result, rerender } = renderHook(() => useSupplyWorkflowState());
    const ref = result.current.supplyRequestCreationRef;
    expect(ref).toEqual({ current: false });
    const pending = deferred();
    global.fetch.mockReturnValue(pending.promise);
    const first = createSupplyActions(context({ supplyRequestCreationRef: ref })).saveRequest();
    act(() => { result.current.setSupplyTab('all'); });
    rerender();
    expect(result.current.supplyRequestCreationRef).toBe(ref);
    const second = createSupplyActions(context({ supplyRequestCreationRef: result.current.supplyRequestCreationRef })).saveRequest();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    pending.resolve(response({ id: 31, status: 'Новая' }));
    await Promise.all([first, second]);
  });

  it('passes the stable workflow guard through the real app action builder', async () => {
    const deps = context();
    const build = () => buildAppActionGroups({
      API: deps.API, user: deps.user, companyContext: deps.companyContext,
      constants: { ROLE_LABELS: {} },
      appMainState: deps, supplyWorkflowState: deps, coreRuntime: deps,
      businessRuntime: deps,
    });
    const pending = deferred();
    global.fetch.mockReturnValue(pending.promise);
    const first = build().supplyActions.saveRequest();
    const duplicate = build().supplyActions.createSupplyReq();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    pending.resolve(response({ id: 31, status: 'Новая' }));
    await Promise.all([first, duplicate]);
  });

  it.each(['saveRequest', 'createSupplyReq'])('retains the draft and releases %s after a rejected HTTP response', async method => {
    const deps = context();
    global.fetch.mockResolvedValueOnce(response({ detail: 'Заявка уже существует' }, false))
      .mockResolvedValueOnce(response({ id: 32, status: 'Новая' }));
    await createSupplyActions(deps)[method]();
    expect(deps.setNewRequest).not.toHaveBeenCalled();
    expect(deps.setNewSupplyReq).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.supplyRequestCreationRef.current).toBe(false);
    await createSupplyActions(deps)[method]();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(deps.refreshData).toHaveBeenCalledTimes(1);
    expect(deps.refreshData).toHaveBeenCalledWith("supply");
  });

  it.each(['saveRequest', 'createSupplyReq'])('handles ambiguous network failure without retrying %s automatically', async method => {
    const deps = context();
    global.fetch.mockRejectedValue(new Error('network unavailable'));
    await expect(createSupplyActions(deps)[method]()).resolves.toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(deps.supplyRequestCreationRef.current).toBe(false);
    expect(deps.setNewRequest).not.toHaveBeenCalled();
    expect(deps.setNewSupplyReq).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('Проверьте список заявок'));
  });

  it.each(['saveRequest', 'createSupplyReq'])('retains the draft when %s returns no confirmed request ID', async method => {
    const deps = context();
    global.fetch.mockResolvedValue(response({}));
    await createSupplyActions(deps)[method]();
    expect(deps.setNewRequest).not.toHaveBeenCalled();
    expect(deps.setNewSupplyReq).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.supplyRequestCreationRef.current).toBe(false);
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('Проверьте список заявок'));
  });

  it.each(['saveRequest', 'createSupplyReq'])('does not retain a successfully saved draft when list refresh fails: %s', async method => {
    const deps = context({ refreshData: jest.fn().mockRejectedValue(new Error('offline')) });
    global.fetch.mockResolvedValue(response({ id: 31, status: 'Новая' }));
    await expect(createSupplyActions(deps)[method]()).resolves.toBeUndefined();
    const reset = method === 'saveRequest' ? deps.setNewRequest : deps.setNewSupplyReq;
    const close = method === 'saveRequest' ? deps.setShowForm : deps.setShowSupplyForm;
    expect(reset).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledWith(false);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('Заявка создана, но список не обновился'));
    expect(deps.supplyRequestCreationRef.current).toBe(false);
  });
});

describe('supplier document calendar after a successful save', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T20:00:00Z'));
    global.fetch = jest.fn().mockImplementation(async () => response({ id: 5 }));
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it.each([[4, '2027-01-01'], [9, '2026-12-31']])(
    'resets forms using only the selected company calendar (profile %i)',
    async (companyId, expected) => {
      const deps = context({
        companyRequisites: { companyId, timeZone: 'Asia/Yekaterinburg' },
        newOfferInvoice: { invoiceNumber: 'T-1', invoiceDate: '2026-12-10', amount: '200' },
        shipmentForm: { shippedQuantity: '1', waybillDate: '2026-12-11' },
        setInvoicingOfferId: jest.fn(), setNewOfferInvoice: jest.fn(),
        setShippingOfferId: jest.fn(), setShipmentForm: jest.fn(),
      });
      const { supplyActions } = buildAppActionGroups({
        API: deps.API, user: { id: 7, role: 'поставщик' }, companyContext: deps.companyContext,
        constants: { ROLE_LABELS: {} }, appMainState: deps, supplyWorkflowState: deps,
        coreRuntime: deps, businessRuntime: deps,
      });
      await supplyActions.createInvoiceFromOffer(71, { draft: true });
      await supplyActions.createShipmentFromOffer({ id: 71 });
      expect(JSON.parse(global.fetch.mock.calls[0][1].body).invoiceDate).toBe('2026-12-10');
      expect(JSON.parse(global.fetch.mock.calls[1][1].body).waybillDate).toBe('2026-12-11');
      expect(deps.setNewOfferInvoice).toHaveBeenCalledWith(expect.objectContaining({ invoiceDate: expected }));
      expect(deps.setShipmentForm).toHaveBeenCalledWith(expect.objectContaining({ waybillDate: expected }));
    }
  );
});
