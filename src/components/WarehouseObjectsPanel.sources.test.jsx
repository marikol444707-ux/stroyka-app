import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WarehouseObjectsPanel from './WarehouseObjectsPanel';

const recipient = {userId:21, name:'Иван', role:'мастер'};
const originalFetch = global.fetch;
const fetchRecipients = async () => ({ ok:true, json:async () => [recipient] });
beforeEach(() => { global.fetch = jest.fn(fetchRecipients); });
afterEach(() => { global.fetch = originalFetch; });
const stock = { id: 7, companyId: 2, name: 'Кабель', project: 'Школа', workPackage: 'Электрика', unit: 'м', quantity: 3 };
const source = (invoiceLineIndex, quantity = '1') => ({ materialName: 'Кабель', workPackage: 'Электрика', unit: 'м', quantity, invoiceId: 5, invoiceLineIndex });
function Editor({ initialItems, stockQuantity = 3, context, onUpdate = () => {} }) {
  const [form, setForm] = React.useState({ items: initialItems, invoiceId: 5, invoiceLineIndex: 2, toPerson: 'Иван', toPersonRole: 'мастер', toUserId: '', transferDate: '2026-09-16', notes: '' });
  return <><WarehouseObjectsPanel C={{}} card={{}} inp={{}} selectedWarehouseProject="Школа" companyContext={context}
    projects={[{ id: 1, companyId: 2, name: 'Школа' }]} visibleActiveProjects={v => v}
    materials={[{ ...stock, quantity: stockQuantity }]} user={{ role: 'кладовщик', name: 'Тест' }}
    renderMaterialReconciliationPanel={() => null}
    newTransfer={form} setNewTransfer={setForm} showTransferForm setShowTransferForm={() => {}}
    supplyRequests={[]} staff={[{ id: 1, name: 'Иван', role: 'мастер', project: 'Школа' }]}
    setMaterialTransfers={onUpdate} setMaterials={onUpdate} notify={() => {}} />
    <output data-testid="editor-state">{JSON.stringify(form.items)}</output></>;
}
const rows = () => JSON.parse(screen.getByTestId('editor-state').textContent);

test('editing and removing one sourced line leaves its same-name sibling unchanged', async () => {
  render(<Editor initialItems={[source(2), source(5)]} />);
  await screen.findByRole('option', {name:/Иван/});
  fireEvent.change(screen.getAllByPlaceholderText('Кол-во *')[0], { target: { value: '2' } });
  expect(rows().map(row => row.quantity)).toEqual(['2', '1']);
  fireEvent.click(screen.getByRole('button', { name: /Удалить.*строка 3/ }));
  expect(rows()).toEqual([expect.objectContaining({ invoiceId: 5, invoiceLineIndex: 5, quantity: '1' })]);
});

test('unsourced material selection still toggles one ordinary row without removing sourced lines', async () => {
  render(<Editor initialItems={[source(2)]} />);
  await screen.findByRole('option', {name:/Иван/});
  const checkbox = screen.getByRole('checkbox');
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  expect(rows()).toHaveLength(2);
  expect(rows()[1]).toMatchObject({ invoiceId: null, invoiceLineIndex: null });
  fireEvent.click(checkbox);
  expect(rows()).toEqual([expect.objectContaining({ invoiceLineIndex: 2 })]);
});

test('aggregate overstock blocks every write before sequential submission', async () => {
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockImplementationOnce(fetchRecipients).mockResolvedValue({ ok: true, json: async () => ({ ok: true, id: 1 }) });
  try {
    render(<Editor initialItems={[source(2, '2'), source(5, '2')]} />);
    await screen.findByRole('option', {name:/Иван/});
    fireEvent.change(screen.getByLabelText('Кому передать'), {target:{value:'21'}});
    expect(screen.getByRole('button', { name: 'Передать' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Передать' }));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0]).toContain('material-transfers/recipients');
    expect(screen.getByRole('button', { name: 'Передать' })).toBeDisabled();
    expect(screen.getByText(/Нельзя выдать больше остатка/)).toBeInTheDocument();
  } finally { global.fetch = previousFetch; }
});

test('valid separate rows submit original identities; ordinary row never inherits parent source', async () => {
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockImplementationOnce(fetchRecipients).mockResolvedValue({ ok: true, json: async () => ({ ok: true, id: 1 }) });
  try {
    render(<Editor initialItems={[source(2), source(5), { ...source(null), invoiceId: null }]} />);
    await screen.findByRole('option', {name:/Иван/});
    fireEvent.change(screen.getByLabelText('Кому передать'), {target:{value:'21'}});
    global.fetch.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Передать' }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(3));
    expect(global.fetch.mock.calls.map(([, options]) => {
      const body = JSON.parse(options.body);
      expect(body).toMatchObject({toUserId:21, toPerson:'Иван', projectId:1});
      return [body.invoiceId, body.invoiceLineIndex];
    })).toEqual([[5, 2], [5, 5], [null, null]]);
  } finally { global.fetch = previousFetch; }
});

async function openBatch() {
  render(<Editor initialItems={[source(2), source(5)]} />);
  await screen.findByRole('option', {name:/Иван/});
  fireEvent.change(screen.getByLabelText('Кому передать'), {target:{value:'21'}});
  global.fetch.mockClear();
  return screen.getByRole('button',{name:'Передать'});
}

const saved = id => ({ok:true,status:200,json:async()=>({ok:true,id})});
const sentLines = () => global.fetch.mock.calls.map(([,options])=>JSON.parse(options.body).invoiceLineIndex);

test('retry after a partial refusal sends only the outstanding invoice line',async()=>{
  const send = await openBatch();
  global.fetch.mockResolvedValueOnce(saved(34))
    .mockResolvedValueOnce({ok:false,status:409,json:async()=>({detail:'Партия изменилась'})})
    .mockResolvedValueOnce(saved(35));
  fireEvent.click(send);
  await screen.findByText(/Партия изменилась/);
  expect(rows().map(item=>item.invoiceLineIndex)).toEqual([5]);
  expect(global.fetch.mock.calls[0][1].headers['X-Company-Id']).toBe('2');
  fireEvent.click(send);
  await waitFor(()=>expect(sentLines()).toEqual([2,5,5]));
});

test('warehouse transfer locks the form during both writes and blocks a second click',async()=>{
  const send = await openBatch();
  let resolveFirst;
  global.fetch.mockImplementationOnce(()=>new Promise(resolve=>{resolveFirst=resolve;})).mockResolvedValue(saved(35));
  fireEvent.click(send);
  fireEvent.click(send);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Кому передать')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Отмена'})).toBeDisabled();
  resolveFirst(saved(34));
  await waitFor(()=>expect(sentLines()).toEqual([2,5]));
  await waitFor(()=>expect(rows()).toEqual([]));
  expect(screen.getByRole('button',{name:'Отмена'})).toBeEnabled();
});

test.each(['missing id','offline','invalid json'])('no blind retry after an uncertain transfer (%s)',async mode=>{
  const send = await openBatch();
  global.fetch.mockResolvedValueOnce(saved(34)).mockImplementationOnce(async()=>{
    if(mode==='offline') throw Error('offline');
    return {ok:true,status:200,json:async()=>{
      if(mode==='invalid json') throw Error('invalid');
      return {ok:true};
    }};
  });
  fireEvent.click(send);
  const check = await screen.findByLabelText(/Сверил журнал/);
  expect(rows().map(item=>item.invoiceLineIndex)).toEqual([5]);
  expect(send).toBeDisabled();
  fireEvent.click(send);
  expect(sentLines()).toEqual([2,5]);
  fireEvent.click(check);
  expect(send).toBeEnabled();
});

test('changing company stops the batch before the next write and suppresses a stale response',async()=>{
  const props = {initialItems:[source(2),source(5)],onUpdate:jest.fn()};
  const view = render(<Editor {...props} context={{mode:'company',selectedCompanyId:2}}/>);
  await screen.findByRole('option',{name:/Иван/});
  fireEvent.change(screen.getByLabelText('Кому передать'),{target:{value:'21'}});
  global.fetch.mockClear();
  let resolveFirst;
  global.fetch.mockImplementationOnce(()=>new Promise(resolve=>{resolveFirst=resolve;}));
  fireEvent.click(screen.getByRole('button',{name:'Передать'}));
  view.rerender(<Editor {...props} context={{mode:'company',selectedCompanyId:9}}/>);
  resolveFirst(saved(34));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Передать'})).toBeDisabled());
  expect(sentLines()).toEqual([2]);
  expect(props.onUpdate).not.toHaveBeenCalled();
});
