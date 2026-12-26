import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import ReimburseModal from './ReimburseModal';
import AppWorkflowModals from './AppWorkflowModals';


describe('ReimburseModal ownership payload', () => {
  beforeEach(() => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({ok:true})});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('submits only the status and lets the server derive the approver', async () => {
    render(
      <ReimburseModal
        showReimburseModal
        setShowReimburseModal={jest.fn()}
        C={{text:'#111',textSec:'#666',textMuted:'#888',warning:'#a60',warningLight:'#fff',warningBorder:'#ddd',accent:'#f60',bg:'#fff',bgWhite:'#fff',border:'#ddd'}}
        card={{}}
        btnG={{}}
        btnO={{}}
        btnR={{}}
        ownExpenses={[{id:9,status:'Ожидает',employeeId:23,employeeName:'Мастер',description:'Бензин',amount:500,projectName:''}]}
        users={[]}
        staff={[]}
        roleLabels={{}}
        expenseCategories={[]}
        fileSrc={value => value}
        setShowPhotoModal={jest.fn()}
        API=""
        user={{name:'Клиентская подмена'}}
        loadAll={jest.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', {name:'Возместить'}));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const [, request] = global.fetch.mock.calls[0];
    expect(JSON.parse(request.body)).toEqual({status:'Возмещено'});
    expect(request.body).not.toContain('Клиентская подмена');
  });
});

function renderProjectExpense(overrides = {}) {
  const loadAll = jest.fn().mockResolvedValue(undefined);
  const setShowPhotoModal = jest.fn();
  const setShowReimburseModal = jest.fn();
  const result = render(<ReimburseModal
    showReimburseModal setShowReimburseModal={setShowReimburseModal}
    C={{}} users={[]} staff={[]} roleLabels={{}} expenseCategories={[]}
    ownExpenses={[{
      id: 9, status: 'Ожидает', employeeId: 23, employeeName: 'Мастер',
      description: 'Бензин', amount: 500, projectId: 41, projectName: 'Объект', ...overrides,
    }]}
    fileSrc={value => 'https://api.test' + value} setShowPhotoModal={setShowPhotoModal}
    API="/api" user={{name: 'Бухгалтер'}} loadAll={loadAll}
  />);
  return {...result, loadAll, setShowPhotoModal, setShowReimburseModal};
}

describe('ReimburseModal reimbursement and receipt regressions', () => {
  const originalFetch = global.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({ok: true})});
    URL.createObjectURL = jest.fn().mockReturnValueOnce('blob:receipt-one').mockReturnValueOnce('blob:receipt-two');
    URL.revokeObjectURL = jest.fn();
  });

  it('does not reimburse after canceling the amount and employee confirmation', () => {
    renderProjectExpense();
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', {name:'Возместить'}));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/500.*Мастер/));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    global.fetch = originalFetch;
    if (originalCreateObjectURL) URL.createObjectURL = originalCreateObjectURL;
    else delete URL.createObjectURL;
    if (originalRevokeObjectURL) URL.revokeObjectURL = originalRevokeObjectURL;
    else delete URL.revokeObjectURL;
  });

  it('sends the entered explanation to the reviewer endpoint and ignores cancellation', async () => {
    const prompt = jest.spyOn(window, 'prompt').mockReturnValueOnce(null).mockReturnValueOnce('  Нет чека  ');
    const {loadAll} = renderProjectExpense();
    fireEvent.click(screen.getByRole('button', {name:'Отклонить'}));
    expect(global.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name:'Отклонить'}));
    await waitFor(() => expect(loadAll).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Отклонено', rejectionReason:'Нет чека'});
    prompt.mockRestore();
  });

  it('sends an explicit original expense link and does not merge by amount alone', async () => {
    const loadAll = jest.fn().mockResolvedValue(undefined);
    render(<ReimburseModal
      showReimburseModal setShowReimburseModal={jest.fn()}
      C={{}} staff={[]} roleLabels={{}} expenseCategories={[]}
      ownExpenses={[{
        id: 9, status: 'Ожидает', employeeId: 23, employeeName: 'Мастер',
        description: 'Доставка', amount: 2000, companyId: 7, projectId: 41, projectName: 'Объект',
      }]}
      manualExpenses={[{id: 15, companyId: 7, projectId: 41, project: 'Объект', amount: 2000, note: 'Доставка лесов', source: 'manual'}]}
      warehouseInvoices={[{id: 8, projectId: 41, project: 'Объект', totalWithVat: 2000, status: 'Аннулирована', number: 'СТОРНО'}]}
      fileSrc={value => value} setShowPhotoModal={jest.fn()}
      API="/api" loadAll={loadAll}
    />);
    expect(screen.queryByText(/Приход №8/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Связь для траты 9'), {target: {value: 'expense:15'}});
    fireEvent.click(screen.getByRole('button', {name: 'Возместить'}));
    await waitFor(() => expect(loadAll).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
      status: 'Возмещено', linkedExpenseId: 15,
    });
  });

  it('reimburses a project expense with one PUT and leaves project payment creation to the server', async () => {
    const {loadAll} = renderProjectExpense();
    fireEvent.click(screen.getByRole('button', {name: 'Возместить'}));
    await waitFor(() => expect(loadAll).toHaveBeenCalledTimes(1));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('/api/own-expenses/9', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({status: 'Возмещено'}),
    }));
    expect(global.fetch.mock.calls.some(([url]) => url.includes('/project-payments'))).toBe(false);
  });

  it('shows the server message on HTTP 403 and does not refresh or create a payment', async () => {
    const message = 'Недостаточно прав для возмещения расхода';
    global.fetch.mockResolvedValue({ok: false, status: 403, json: async () => ({detail: message})});
    const {loadAll, setShowReimburseModal} = renderProjectExpense();
    fireEvent.click(screen.getByRole('button', {name: 'Возместить'}));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(loadAll).not.toHaveBeenCalled();
    expect(setShowReimburseModal).not.toHaveBeenCalled();
    expect(global.fetch.mock.calls.some(([url]) => url.includes('/project-payments'))).toBe(false);
    expect(screen.getByRole('button', {name: 'Возместить'})).toBeEnabled();
  });

  it('blocks a second approval while its PUT is pending', async () => {
    let resolvePut;
    const pending = new Promise(resolve => { resolvePut = resolve; });
    global.fetch.mockImplementation((_url, options) => options?.method === 'PUT'
      ? pending : Promise.resolve({ok: true, json: async () => ({ok: true})}));
    const {loadAll} = renderProjectExpense();
    const approve = screen.getByRole('button', {name: 'Возместить'});
    await act(async()=>{fireEvent.click(approve);});
    const disabledWhilePending = approve.disabled;
    fireEvent.click(approve);
    const putCountWhilePending = global.fetch.mock.calls.filter(([, options]) => options.method === 'PUT').length;
    expect(loadAll).not.toHaveBeenCalled();
    await act(async () => { resolvePut({ok: true, json: async () => ({ok: true})}); });
    expect({disabledWhilePending, putCountWhilePending}).toEqual({disabledWhilePending: true, putCountWhilePending: 1});
    expect(loadAll).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a confirmed payout from a failed refresh, and retries only the read', async () => {
    const {loadAll} = renderProjectExpense();
    loadAll.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByRole('button', {name:'Возместить'}));
    expect(await screen.findByRole('alert')).toHaveTextContent(/возмещение сохранено/i);
    expect(screen.getByRole('button', {name:'Возместить'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name:'Обновить список'}));
    await waitFor(() => expect(loadAll).toHaveBeenCalledTimes(2));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it.each([{ok:true, redirected:true}, {ok:true, json:async()=>({ok:false})}, {ok:false, status:502}])(
    'asks to reconcile an unconfirmed response before another payment (%j)', async response => {
      const {loadAll} = renderProjectExpense();
      global.fetch.mockResolvedValueOnce(response);
      fireEvent.click(screen.getByRole('button', {name:'Возместить'}));
      expect(await screen.findByRole('alert')).toHaveTextContent(/нет подтверждения/i);
      expect(screen.getByRole('button', {name:'Отклонить'})).toBeDisabled();
      expect(loadAll).not.toHaveBeenCalled();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('uses the exact company staff card even when a different user has its number', () => {
    render(<ReimburseModal showReimburseModal C={{}} roleLabels={{}} expenseCategories={[]}
      users={[{id:23, role:'директор'}]} staff={[
        {id:23, companyId:3, role:'бухгалтер'}, {id:23, companyId:2, role:'прораб', name:'Имя после смены'},
      ]} ownExpenses={[{id:9, companyId:2, employeeId:23, employeeName:'Иван', amount:20, status:'Ожидает'}]}/>);
    expect(screen.getByText('прораб')).toBeInTheDocument();
    expect(screen.queryByText('директор')).toBeNull();
  });

  it('loads each protected receipt with credentials and opens its blob preview', async () => {
    global.fetch.mockResolvedValue({ok: true, blob: async () => new Blob(['receipt'], {type: 'image/png'})});
    const {container, unmount, setShowPhotoModal} = renderProjectExpense({
      photoUrl: '/tenant-files/91/content, /tenant-files/92/content',
    });
    try {
      for (const id of [91, 92]) {
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
          `https://api.test/tenant-files/${id}/content`,
          expect.objectContaining({credentials: 'include', cache: 'no-store'}),
        ));
      }
      await waitFor(() => expect(Array.from(container.querySelectorAll('img')).map(img => img.getAttribute('src')))
        .toEqual(['blob:receipt-one', 'blob:receipt-two']));
      const images = container.querySelectorAll('img');
      fireEvent.click(images[0]);
      fireEvent.click(images[1]);
      expect(setShowPhotoModal.mock.calls).toEqual([['blob:receipt-one'], ['blob:receipt-two']]);
    } finally {
      unmount();
    }
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt-one');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:receipt-two');
  });
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

test('the workflow keeps only one reimbursement window across ledger updates and removes it on close', async () => {
  const view = (showReimburseModal, ownExpenses) => <AppWorkflowModals
    ui={{C: {}}} actions={{setScanningInvoice: jest.fn()}} constants={{roleLabels: {}, expenseCategories: []}}
    state={{showReimburseModal, ownExpenses, user: {id: 5}, companyContext: {selectedCompanyId: 2}}}
  />;
  const heading = '💰 Возмещения сотрудникам';
  const {rerender} = render(view(false, []));
  rerender(view(true, []));
  await screen.findByText(heading);
  const items = [{id: 17, amount: 300, status: 'Ожидает', description: 'Доставка'}];
  rerender(view(true, items));
  rerender(view(true, items.slice()));
  expect(screen.getAllByText(heading)).toHaveLength(1);
  expect(screen.getAllByText('Доставка')).toHaveLength(1);
  rerender(view(false, items));
  expect(screen.queryByText(heading)).toBeNull();
});

describe('FIN-01 · personal receipt and warehouse intake', () => {
  const originalFetch = global.fetch;
  const receipt = {id:9,companyId:7,projectId:41,projectName:'Цех',status:'Ожидает',amount:3000};
  const invoice = {id:8,companyId:7,projectId:41,totalWithVat:3000};
  const view = (invoices, expense=receipt) => <ReimburseModal showReimburseModal C={{}} roleLabels={{}}
    expenseCategories={[]} ownExpenses={[expense]} warehouseInvoices={invoices} API="" loadAll={jest.fn()}/>;
  const approve = () => screen.getByRole('button',{name:'Возместить'});
  const select = value => fireEvent.change(screen.getByLabelText('Связь для траты 9'),{target:{value}});
  beforeEach(() => {
    jest.spyOn(window,'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ok:true,json:async()=>({ok:true})});
  });
  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

  it.each([['invoice:8',{linkedWarehouseInvoiceId:8}],['separate',{}]])(
    'requires an explicit decision before reimbursement (%s)', async (value, fields) => {
      render(view([invoice,{...invoice,id:12,companyId:9},{...invoice,id:13,projectId:42},
        {...invoice,id:14,totalWithVat:3000.01},{...invoice,id:15,status:'Аннулирована'}]));
      expect(screen.getAllByRole('option',{name:/Приход/})).toHaveLength(1);
      expect(approve()).toBeDisabled();
      fireEvent.click(approve());
      expect(global.fetch).not.toHaveBeenCalled();
      select(value);
      fireEvent.click(approve());
      await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
      expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Возмещено', ...fields});
    });

  it('does not send an invisible selection after the intake disappears', () => {
    const page = render(view([invoice]));
    select('invoice:8');
    page.rerender(view([]));
    expect(approve()).toBeDisabled();
    expect(screen.getByText('Выберите заново')).toBeInTheDocument();
    select('separate');
    expect(approve()).toBeEnabled();
  });

  it('keeps a stored link visible even when the invoice is off the loaded page', () => {
    render(view([],{...receipt,linkedWarehouseInvoiceId:8}));
    expect(screen.getByText(/Приход №8 · Уже учтено/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(approve()).toBeEnabled();
  });

  it('can replace an annulled stored receipt without offering a second cost', async () => {
    render(view([{...invoice,status:'Аннулирована'},{...invoice,id:10}],{...receipt,linkedWarehouseInvoiceId:8}));
    expect(screen.getByText(/Приход №8 · Документ недействителен/)).toBeInTheDocument();
    expect(screen.queryByRole('option',{name:/отдельный расход/})).toBeNull();
    expect(approve()).toBeDisabled();
    select('invoice:10');
    fireEvent.click(approve());
    await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Возмещено',linkedWarehouseInvoiceId:10});
  });

  it('keeps an existing valid link by default when a replacement is available', async () => {
    render(view([invoice,{...invoice,id:10}],{...receipt,linkedWarehouseInvoiceId:8}));
    expect(screen.getByLabelText('Связь для траты 9')).toHaveDisplayValue('Сохранить текущую связь');
    fireEvent.click(approve());
    await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Возмещено'});
  });

  it('blocks an invalid stored link with no replacement and keeps rejection available', () => {
    render(view([{...invoice,status:'Отклонена'}],{...receipt,linkedWarehouseInvoiceId:8}));
    expect(screen.getByText(/Нет подходящей замены/)).toBeInTheDocument();
    expect(approve()).toBeDisabled();
    expect(screen.getByRole('button',{name:'Отклонить'})).toBeEnabled();
  });

  it('allows restoring the saved link if the replacement disappeared', () => {
    const expense = {...receipt,linkedWarehouseInvoiceId:8};
    const page = render(view([invoice,{...invoice,id:10}],expense));
    select('invoice:10');
    page.rerender(view([invoice],expense));
    expect(approve()).toBeDisabled();
    select('');
    expect(approve()).toBeEnabled();
  });
});
