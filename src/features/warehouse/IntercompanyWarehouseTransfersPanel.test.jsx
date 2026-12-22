import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IntercompanyWarehouseTransfersWorkspace } from './IntercompanyWarehouseTransfersPanel';
import { promptAction } from '../../utils/actionDialogs';

jest.mock('../../utils/actionDialogs', () => ({ promptAction: jest.fn() }));

const companies = [
  { companyId: 2, companyName: 'Компания А', role: 'директор' },
  { companyId: 3, companyName: 'Компания Б', role: 'директор' },
];
const lots = [{ lotId: 17, warehouseInvoiceId: 7, invoiceNumber: 'Н-7', materialName: 'Кабель', unit: 'м', availableQuantity: '10' }];
const requestId = '7a990fae-9d83-4c5d-b22e-8f31d370e5f7';
const outgoing = {
  id: 11, requestId, side: 'source', status: 'pending', sourceCompanyId: 2, destinationCompanyId: 3,
  materialName: 'Кабель', unit: 'м', quantity: 4.25, reason: 'Для другого объекта',
  counterparty: { companyId: 3, name: 'Компания Б' },
  document: { kind: 'intercompany_dispatch', transferId: 11, sourceReceipt: { lotId: 17 } },
};
const incoming = { ...outgoing, side: 'destination', requestId: undefined, counterparty: { companyId: 2, name: 'Компания А' },
  document: { kind: 'intercompany_receipt', transferId: 11 } };
const accepted = { ...incoming, status: 'accepted', movementId: 55, receiptId: 62 };
const response = (data, status = 200) => ({ ok: status === 200, status, json: async () => data });
const panel = (props = {}) => <IntercompanyWarehouseTransfersWorkspace companyId={2} userId={8} companies={companies} editable {...props} />;
const button = name => screen.getByRole('button', { name });
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
let post, rows, available;
beforeEach(() => {
  sessionStorage.clear();
  Object.defineProperty(window, 'crypto', { configurable: true, value: { randomUUID: () => requestId } });
  rows = [];
  available = '10';
  post = jest.fn(async () => response(outgoing));
  global.fetch = jest.fn(async (url, options) => {
    if (options.method === 'POST') return post(url, options);
    if (url.includes('/sources')) return response({ items: [{ ...lots[0], availableQuantity: available }] });
    return response({ items: rows, companyId: Number(options.headers['X-Company-Id']) });
  });
});
afterEach(() => jest.restoreAllMocks());

async function fill() {
  await screen.findByRole('option', { name: /Н-7/ });
  change('Компания-получатель', '3');
  change('Партия материала', '17');
  change('Количество', '4,25');
  change('Основание передачи', outgoing.reason);
}

test('creates a pending transfer with the selected company and exact decimal quantity', async () => {
  render(panel());
  await fill();
  for (const invalid of ['0.0000001', '1e0', '11']) {
    change('Количество', invalid);
    expect(button('Отправить на подтверждение')).toBeDisabled();
  }
  change('Количество', '4,25');
  fireEvent.click(button('Отправить на подтверждение'));
  expect(await screen.findByText(/Передача отправлена на подтверждение/)).toBeInTheDocument();
  const [url, options] = post.mock.calls[0];
  expect(url).toContain('/intercompany-warehouse-transfers');
  expect(options.headers).toMatchObject({ 'X-Company-Id': '2', 'X-Company-Mode': 'company' });
  expect(JSON.parse(options.body)).toEqual({ destinationCompanyId: 3, sourceLotId: 17, requestId, quantity: '4.25', reason: outgoing.reason });
  expect(screen.getByText(/остатки изменятся после подтверждения получателем/i)).toBeInTheDocument();
});

test.each([{ requestId: 'other' }, { quantity: 4 }, { destinationCompanyId: 4 }, { document: {} }])(
  'unconfirmed result %j keeps the exact request for this sender only', async mismatch => {
    post.mockResolvedValueOnce(response({ ...outgoing, ...mismatch }))
      .mockResolvedValueOnce(response({ ...outgoing, status: 'accepted', movementId: 33 }));
    const first = render(panel());
    await fill();
    fireEvent.click(button('Отправить на подтверждение'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/не подтверждён/);
    expect(screen.queryByText(/Передача отправлена/)).not.toBeInTheDocument();
    first.unmount();
    const other = render(panel({ userId: 9 }));
    await screen.findByRole('option', { name: /Н-7/ });
    expect(screen.queryByText('Повторить отправку')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Основание передачи')).toHaveValue('');
    other.unmount();
    render(panel());
    await screen.findByRole('option', { name: /Н-7/ });
    expect(screen.getByLabelText('Количество')).toHaveValue('4.25');
    expect(screen.getByLabelText('Количество')).toBeDisabled();
    fireEvent.click(button('Повторить отправку'));
    expect(await screen.findByText(/уже принята/i)).toBeInTheDocument();
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(sessionStorage.length).toBe(0);
  });

test('definitive first refusal allows correction, ambiguous retry keeps its request', async () => {
  post.mockResolvedValueOnce(response({ detail: 'Недостаточно материала' }, 409))
    .mockRejectedValueOnce(new Error('Связь потеряна'))
    .mockResolvedValueOnce(response({ detail: 'Нет доступа' }, 403));
  render(panel());
  await fill();
  fireEvent.click(button('Отправить на подтверждение'));
  await screen.findByText('Недостаточно материала');
  expect(screen.getByLabelText('Количество')).toBeEnabled();
  change('Количество', '3');
  fireEvent.click(button('Отправить на подтверждение'));
  await screen.findByText('Связь потеряна');
  fireEvent.click(button('Повторить отправку'));
  await screen.findByText('Нет доступа');
  expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
  expect(button('Повторить отправку')).toBeInTheDocument();
});

test('accepts only the full amount with receipt and stock movement evidence', async () => {
  rows = [incoming];
  post.mockResolvedValueOnce(response(accepted));
  const onChanged = jest.fn();
  render(panel({ companyId: 3, onChanged }));
  const accept = await screen.findByRole('button', { name: 'Принять на склад' });
  expect(accept).toBeDisabled();
  change(/Фактически принято/, '3');
  expect(accept).toBeDisabled();
  change(/Фактически принято/, '4,25');
  fireEvent.click(accept);
  await screen.findByText(/Материал принят на склад/);
  expect(post.mock.calls[0][0]).toContain('/intercompany-warehouse-transfers/11/accept');
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({ quantity: '4.25' });
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
});

test.each([{ id: 12 }, { receiptId: null }, { movementId: null }, { quantity: 3 }, { status: 'pending' }])(
  'does not claim acceptance with a mismatched response %j', async mismatch => {
    rows = [incoming];
    post.mockResolvedValueOnce(response({ ...accepted, ...mismatch }));
    render(panel({ companyId: 3 }));
    await screen.findByRole('button', { name: 'Принять на склад' });
    change(/Фактически принято/, '4,25');
    fireEvent.click(button('Принять на склад'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/не подтверждён/);
    expect(screen.queryByText(/Материал принят на склад/)).not.toBeInTheDocument();
  });

test.each([[incoming, 3, 'Отклонить', 'rejected'], [outgoing, 2, 'Отменить передачу', 'cancelled']])(
  'shows the actual decision reason for %j', async (row, companyId, label, status) => {
    rows = [row];
    promptAction.mockResolvedValueOnce({ reason: ' Расхождение ' });
    post.mockImplementationOnce(async () => {
      rows = [{ ...row, status, decisionReason: 'Расхождение' }];
      return response(rows[0]);
    });
    render(panel({ companyId }));
    fireEvent.click(await screen.findByRole('button', { name: label }));
    await screen.findByText(/Причина.*Расхождение/);
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({ reason: 'Расхождение' });
  });

test('refreshes lots after a distribution without resetting the form', async () => {
  const { rerender } = render(panel());
  await fill();
  available = '3';
  rerender(panel({ stockRevision: 1 }));
  await screen.findByRole('option', { name: /3 м/ });
  expect(screen.getByLabelText('Компания-получатель')).toHaveValue('3');
  expect(button('Отправить на подтверждение')).toBeDisabled();
});

test('wrong company cannot appear as an empty list or a valid incoming transfer', async () => {
  rows = [incoming];
  render(panel());
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Принять на склад')).not.toBeInTheDocument();
  expect(screen.queryByText(/передач пока нет/)).not.toBeInTheDocument();
});

test('legacy drafts without an owner are not exposed or replayed after the update', async () => {
  sessionStorage.setItem('intercompany-warehouse-transfer.pending.v1.2', JSON.stringify({
    requestId, destinationCompanyId: 3, sourceLotId: 17, quantity: '3', reason: 'Старая отправка',
  }));
  render(panel());
  await fill();
  expect(screen.queryByText('Повторить отправку')).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue('Старая отправка')).not.toBeInTheDocument();
  expect(button('Отправить на подтверждение')).toBeDisabled();
  fireEvent.click(button('Список проверен, нужна новая передача'));
  expect(button('Отправить на подтверждение')).toBeEnabled();
  expect(post).not.toHaveBeenCalled();
});

test('read-only view cannot submit or restore an operation', async () => {
  rows = [incoming];
  render(panel({ companyId: 3, editable: false }));
  await screen.findByText(/№ 11/);
  expect(screen.queryByText('Принять на склад')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Количество')).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('delayed stock response cannot overwrite a more recent balance', async () => {
  let finish;
  fetch.mockResolvedValueOnce(response({ items: [], companyId: 2 }))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { rerender } = render(panel());
  available = '2';
  rerender(panel({ stockRevision: 1 }));
  await screen.findByRole('option', { name: /2 м/ });
  finish(response({ items: lots }));
  await fill();
  expect(button('Отправить на подтверждение')).toBeDisabled();
});
