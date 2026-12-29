import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import WarehouseObjectsPanel from './WarehouseObjectsPanel';

const recipient = {userId:21, name:'Иван', role:'мастер'};
const originalFetch = global.fetch;
const fetchRecipients = async () => ({ ok:true, json:async () => [recipient] });
beforeEach(() => { global.fetch = jest.fn(fetchRecipients); });
afterEach(() => { global.fetch = originalFetch; });
const stock = { id: 7, companyId: 2, name: 'Кабель', project: 'Школа', workPackage: 'Электрика', unit: 'м', quantity: 3 };
const source = (invoiceLineIndex, quantity = '1') => ({ materialName: 'Кабель', workPackage: 'Электрика', unit: 'м', quantity, invoiceId: 5, invoiceLineIndex });
function Editor({ initialItems, stockQuantity = 3, requests = [], convert = () => null, context, onUpdate = () => {}, secondProject = false, isMobile = false }) {
  const [project, setProject] = React.useState('Школа');
  const projects = [{ id: 1, companyId: 2, name: 'Школа' }];
  const materials = [{ ...stock, quantity: stockQuantity }];
  if (secondProject) {
    projects.push({id:2, companyId:2, name:'Цех'});
    materials.push({...stock, id:8, project:'Цех', quantity:1});
  }
  const [form, setForm] = React.useState({ items: initialItems, invoiceId: 5, invoiceLineIndex: 2, toPerson: 'Иван', toPersonRole: 'мастер', toUserId: '', transferDate: '2026-09-16', notes: '' });
  return <><WarehouseObjectsPanel C={{}} card={{}} inp={{}} isMobile={isMobile}
    selectedWarehouseProject={project} setSelectedWarehouseProject={setProject} companyContext={context}
    projects={projects} visibleActiveProjects={v => v}
    materials={materials} user={{ role: 'кладовщик', name: 'Тест' }}
    renderMaterialReconciliationPanel={() => null}
    newTransfer={form} setNewTransfer={setForm} showTransferForm setShowTransferForm={() => {}}
    supplyRequests={requests} _normalizeUnit={unit => unit.trim().toLowerCase()} convertUnits={convert} staff={[{ id: 1, name: 'Иван', role: 'мастер', project: 'Школа' }]}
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

const otherRecipient = {userId:22, name:'Лев', role:'мастер'};
const chooseProject = value => fireEvent.change(screen.getByLabelText('Объект передачи'), {target:{value}});
const chooseRecipient = value => fireEvent.change(screen.getByLabelText('Кому передать'), {target:{value}});
const sendButton = () => screen.getByRole('button', {name:'Передать'});

test.each([false,true])('changing object resets the invoice draft and uses new stock and recipients, mobile %p', async isMobile => {
  global.fetch.mockImplementationOnce(fetchRecipients).mockResolvedValueOnce({
    ok:true, json:async () => [otherRecipient],
  });
  render(<Editor secondProject isMobile={isMobile} initialItems={[source(2,'2')]}/>);
  await screen.findByRole('option', {name:/Иван/});
  chooseRecipient('21');
  expect(sendButton()).toBeEnabled();
  expect(screen.getAllByText('Остаток: 3 м').length).toBeGreaterThan(0);
  const search = screen.getByPlaceholderText(/Поиск для передачи/);
  fireEvent.change(search, {target:{value:'Кабель'}});
  chooseProject('Цех');
  expect(search).toHaveValue('');
  expect(rows()).toEqual([]);
  expect(screen.getByLabelText('Кому передать')).toBeDisabled();
  await screen.findByRole('option', {name:/Лев/});
  expect(screen.queryByRole('option', {name:/Иван/})).toBeNull();
  expect(screen.getByLabelText('Кому передать')).toHaveValue('');
  expect(screen.getByText('Остаток: 1 м')).toBeInTheDocument();
  expect(screen.queryByText('Остаток: 3 м')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox'));
  const quantity = screen.getByPlaceholderText('Кол-во *');
  fireEvent.change(quantity, {target:{value:'2'}});
  chooseRecipient('22');
  expect(screen.getByText(/Нельзя выдать больше остатка/)).toBeInTheDocument();
  expect(sendButton()).toBeDisabled();
  fireEvent.change(quantity, {target:{value:'1'}});
  expect(sendButton()).toBeEnabled();
  expect(global.fetch.mock.calls.map(([url]) => url.split('?')[1])).toEqual(['project_id=1','project_id=2']);
});

test('an older recipient response is ignored even after switching back to the same object', async () => {
  let finish;
  global.fetch.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
    .mockResolvedValueOnce({ok:true, json:async () => []})
    .mockResolvedValueOnce({ok:true, json:async () => [otherRecipient]});
  render(<Editor secondProject initialItems={[]}/>);
  chooseProject('Цех');
  await screen.findByText(/Нет доступных исполнителей/);
  chooseProject('Школа');
  await screen.findByRole('option', {name:/Лев/});
  chooseRecipient('22');
  await act(async () => { finish(await fetchRecipients()); });
  expect(screen.queryByRole('option', {name:/Иван/})).toBeNull();
  expect(screen.getByLabelText('Кому передать')).toHaveValue('22');
  expect(sendButton()).toBeDisabled();
  expect(global.fetch).toHaveBeenCalledTimes(3);
});

test('a shared recipient must be selected again and a failed reload leaves no cached option', async () => {
  global.fetch.mockImplementationOnce(fetchRecipients).mockImplementationOnce(fetchRecipients)
    .mockRejectedValueOnce(new Error('offline'));
  render(<Editor secondProject initialItems={[source(2)]}/>);
  await screen.findByRole('option', {name:/Иван/});
  chooseRecipient('21');
  expect(sendButton()).toBeEnabled();
  chooseProject('Цех');
  await screen.findByRole('option', {name:/Иван/});
  expect(screen.getByLabelText('Кому передать')).toHaveValue('');
  chooseRecipient('21');
  chooseProject('Школа');
  await screen.findByText(/Не удалось получить исполнителей/);
  expect(screen.queryByRole('option', {name:/Иван/})).toBeNull();
  expect(screen.getByLabelText('Кому передать')).toBeDisabled();
  expect(sendButton()).toBeDisabled();
  expect(global.fetch).toHaveBeenCalledTimes(3);
});


test('warehouse object list is explicit when empty and does not invent any object',()=>{
 const props={C:{},card:{},inp:{},projects:[],materials:[],visibleActiveProjects:v=>v,
   selectedWarehouseProject:null,setSelectedWarehouseProject:jest.fn(),newTransfer:{},user:{role:'снабженец'},
   companyContext:{mode:'company',selectedCompanyId:2},refreshData:jest.fn()};
 const {rerender}=render(<WarehouseObjectsPanel {...props}/>);
 expect(screen.getByText('Нет доступных активных объектов.')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Обновить список объектов'})).toBeInTheDocument();
 rerender(<WarehouseObjectsPanel {...props} projects={[{id:1,name:'Назначенный объект'}]}/>);
 expect(screen.queryByText('Нет доступных активных объектов.')).not.toBeInTheDocument();
 expect(screen.getByText('Назначенный объект')).toBeInTheDocument();
});

const request = { project: 'Школа', materialName: 'Кабель', unit: 'км', quantity: 0.002, status: 'Утверждена' };

test.each([false, true])('zero stock explains inspection before conversion, mobile %s', async isMobile => {
  const convert = jest.fn();
  render(<Editor initialItems={[source(2)]} stockQuantity={0} requests={[request]} convert={convert} isMobile={isMobile} />);
  await screen.findByRole('option', {name: /Иван/});
  chooseRecipient('21');
  expect(screen.getByText(/входной контроль/)).toBeVisible();
  expect(screen.getByText(/Доступно 0 м/)).toBeVisible();
  expect(screen.queryByText(/Конверсия не задана/)).toBeNull();
  expect(convert).not.toHaveBeenCalled();
  expect(sendButton()).toBeDisabled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test.each([
  ['different material', [{...request, materialName: 'Кабель оптический'}]],
  ['other project', [{...request, project: 'Цех'}]],
  ['same project name but different id', [{...request, project_id: 55}]],
  ['empty quantity', [{...request, quantity: ''}]],
  ['empty unit', [{...request, unit: ''}]],
  ['different company', [{...request, companyId: 3}]],
  ['rejected', [{...request, status: 'Отклонена'}]],
  ['ambiguous', [request, {...request, quantity: 1}]],
  ['same unit', [{...request, unit: ' М '}]],
])('does not suggest a conversion for %s', async (_, requests) => {
  const convert = jest.fn();
  render(<Editor initialItems={[source(2)]} requests={requests} convert={convert} />);
  await screen.findByRole('option', {name: /Иван/});
  expect(convert).not.toHaveBeenCalled();
  expect(screen.queryByText(/входной контроль|Конверсия не задана/)).toBeNull();
});

test('a single matching request still offers a known conversion and preserves the source', async () => {
  const requests = [{...request, materialName: 'Кабель связи'}, {...request, materialName: ' КАБЕЛЬ '}];
  render(<Editor initialItems={[source(2)]} requests={requests} convert={() => ({qty: 2})} />);
  await screen.findByRole('option', {name: /Иван/});
  await act(async () => { fireEvent.click(screen.getByRole('button', {name: 'Подставить 2.00 м'})); });
  expect(rows()[0]).toMatchObject({quantity: 2, invoiceId: 5, invoiceLineIndex: 2});
});

test('explains manual conversion only where stock and a matching request exist', async () => {
  render(<Editor initialItems={[source(2)]} requests={[request]} />);
  await screen.findByRole('option', {name: /Иван/});
  expect(screen.getByText(/Конверсия не задана/)).toBeVisible();
  expect(screen.queryByText(/входной контроль/)).toBeNull();
});

test.each(['кладовщик', 'снабженец'])('warehouse separates a failed read from empty results for %s', async role => {
  const refreshData = jest.fn();
  const company = {mode:'company', selectedCompanyId:2};
  const panel = (status, context = company) => <WarehouseObjectsPanel
    C={{}} card={{}} inp={{}} projects={[]} materials={[]} visibleActiveProjects={v => v}
    selectedWarehouseProject={null} setSelectedWarehouseProject={jest.fn()} newTransfer={{}}
    user={{role}} companyContext={context} refreshData={refreshData} warehouseProjectsStatus={status}
  />;
  const retry = () => screen.queryByRole('button', {name:'Обновить список объектов'});
  const {rerender} = render(panel('idle'));
  expect(screen.getByRole('status')).toHaveTextContent('ещё не загружен');
  for (const [status, context, expected] of [
    ['ready', {...company, loading:true}, 'Загружаем компанию'],
    ['ready', {...company, error:true}, 'Не удалось определить компанию'],
    ['ready', {mode:'group'}, 'Выберите компанию'],
    ['unavailable', company, 'Не удалось подтвердить доступ'],
    ['loading', company, 'Загружаем объекты'],
  ]) {
    rerender(panel(status, context));
    expect(screen.getByRole('status')).toHaveTextContent(expected);
    expect(screen.queryByText('Нет доступных активных объектов.')).toBeNull();
    expect(retry()).toBeNull();
  }
  rerender(panel('error'));
  expect(screen.getByRole('status')).toHaveTextContent('Не удалось загрузить объекты');
  expect(screen.queryByText('Нет доступных активных объектов.')).toBeNull();
  fireEvent.click(retry());
  await waitFor(() => expect(retry()).toBeEnabled());
  expect(refreshData.mock.calls).toEqual([['warehouse']]);
  rerender(panel('ready'));
  expect(screen.getByRole('status')).toHaveTextContent('Нет доступных активных объектов.');
  expect(screen.getByRole('status')).toHaveTextContent('Архивные и завершённые');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('warehouse hides an ineffective retry when the role cannot refresh projects', () => {
  render(<WarehouseObjectsPanel C={{}} card={{}} inp={{}} projects={[]} materials={[]}
    visibleActiveProjects={v => v} user={{role:'бухгалтер'}} newTransfer={{}}
    companyContext={{mode:'company', selectedCompanyId:2}}
    warehouseProjectsStatus="noRefresh" refreshData={jest.fn()} />);
  expect(screen.getByText('Нет доступных активных объектов.')).toBeInTheDocument();
  expect(screen.queryByRole('button', {name:'Обновить список объектов'})).toBeNull();
});
