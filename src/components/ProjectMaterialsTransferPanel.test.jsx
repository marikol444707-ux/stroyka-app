import * as dialogs from '../utils/actionDialogs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ProjectMaterialsTransferPanel from './ProjectMaterialsTransferPanel';
import { TransferRecipientSelect } from './materials/ProjectMaterialsTransferParts';

const staff = [
  {id: 901, accessUserId: 42, name: 'Иван Петров', role: 'мастер'},
  {id: 902, accessUserId: 41, name: 'Иван Петров', role: 'мастер'},
];
const recipients = [{userId:42, name:'Иван Петров', role:'мастер'}, {userId:41, name:'Иван Петров', role:'мастер'},
  {userId:45, name:'Подрядчик', role:'субподрядчик'}];
const mockIssue = (result = {ok:true,id:77}, list = recipients) => jest.fn(async (url) =>
  ({ok:true,status:200,json:async()=>url.includes('/material-transfers/recipients?') ? list : result}));
const postCalls = () => global.fetch.mock.calls.filter(([, options]) => options?.method === 'POST');
const transfers = [
  {id: 1, projectName: 'Объект', toPerson: 'Иван Петров', toUserId: 41, materialName: 'Кабель', unit: 'м', quantity: 10, signed: true},
  {id: 2, projectName: 'Объект', toPerson: 'Иван Петров', toUserId: 42, materialName: 'Кабель', unit: 'м', quantity: 20, signed: true},
];

function panelElement(overrides = {}) {
  return <ProjectMaterialsTransferPanel
    projectName="Объект" C={{}} inp={{}} user={{name: 'Кладовщик'}} staff={staff} normalizeUnit={value=>value}
    newTransfer={{toPerson: 'Иван Петров', toUserId: 41, toPersonRole: 'мастер',
      materialName: 'Кабель', unit: 'м', quantity: 1, notes: '', transferDate: '2026-09-18'}}
    setNewTransfer={() => {}} materialTransfers={transfers}
    workJournal={[
      {project: 'Объект', masterId: 41, masterName: 'Прежняя фамилия', materialsUsed: [{name: 'Кабель', quantity: 2}]},
      {project: 'Объект', masterId: 42, masterName: 'Иван Петров', materialsUsed: [{name: 'Кабель', quantity: 3}]},
    ]}
    history={[
      {project: 'Объект', type: 'возврат от мастера', sourceType: 'material_return_user', sourceId: 41,
        issuedBy: 'Прежняя фамилия', material: 'Кабель', quantity: 1},
      {project: 'Объект', type: 'возврат от мастера', sourceType: 'material_return_user', sourceId: 42,
        issuedBy: 'Иван Петров', material: 'Кабель', quantity: 4},
    ]}
    {...overrides}
  />;
}
function renderPanel(overrides = {}) {
  return render(panelElement(overrides));
}

test('table balances distinguish same-name recipients by transfer user ID', () => {
  renderPanel();
  const rows = screen.getAllByRole('row').slice(1);
  expect(within(rows[0]).getAllByRole('cell')[4]).toHaveTextContent('7 м');
  expect(within(rows[1]).getAllByRole('cell')[4]).toHaveTextContent('13 м');
});

test('журнал показывает дату передачи и сохраняет пустую ячейку без даты', () => {
  renderPanel({materialTransfers: [{...transfers[0], transferDate: '2026-12-29'}, transfers[1]]});
  const rows = screen.getAllByRole('row').slice(1);
  expect(within(rows[0]).getAllByRole('cell')[5]).toHaveTextContent('29.12.2026');
  expect(within(rows[1]).getAllByRole('cell')[5]).toBeEmptyDOMElement();
});

test('form balance follows the selected user instead of the first same-name staff row', () => {
  renderPanel({showTransferForm: true});
  expect(screen.getByText('У получателя: 7 м')).toBeInTheDocument();
});

test('recipient selection uses the authorized account ID, not the personnel record ID', () => {
  const setNewTransfer = jest.fn();
  render(<TransferRecipientSelect recipients={recipients.slice(0,2)} setNewTransfer={setNewTransfer}/>);
  const options = screen.getAllByRole('option');
  expect(options.map(option => option.value)).toEqual(['', 'user:42', 'user:41']);
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'user:41'}});
  expect(setNewTransfer.mock.calls[0][0]({})).toMatchObject({toUserId: 41, toPerson: 'Иван Петров'});
});

test('a recipient list without authorized accounts cannot submit an unlinked person by name', () => {
  render(<TransferRecipientSelect recipients={[]} setNewTransfer={jest.fn()} recipientNotice="Нет активных исполнителей"/>);
  expect(screen.getByRole('combobox')).toBeDisabled();
  expect(screen.getAllByRole('option')).toHaveLength(1);
  expect(screen.getByRole('status')).toHaveTextContent('Нет активных исполнителей');
});

const bag = {materialName:'Смесь', quantity:1, unit:'мешок', workPackage:'Основная'};
const source = {id:25, companyId:2, projectId:11, project:'Объект', number:'П-25', date:'2026-12-16',
  status:'Принята', sourceType:'supply_delivery', supplyDeliveryId:32,
  items:[{...bag, invoiceLineIndex:0, outsideEstimate:true}]};
function setupIssue(invoices,extra={}) {
  const updates = jest.fn();
  const materials = [{...bag,name:bag.materialName,companyId:2,projectId:11,project:'Объект'},
    {...bag,name:bag.materialName,companyId:3,projectId:11,project:'Объект'},
    {...bag,name:bag.materialName,companyId:2,projectId:12,project:'Объект'},
    {...bag,name:bag.materialName,unit:'кг',companyId:2,projectId:11,project:'Объект'}];
  renderPanel({showTransferForm:true, companyId:2, projectId:11, invoices, materials,
    newTransfer:{...bag,toPerson:'Иван Петров',toUserId:41,toPersonRole:'мастер',notes:'',transferDate:'2026-12-16'},
    setMaterials:updates,setMaterialTransfers:jest.fn(),setShowTransferForm:jest.fn(),...extra});
  return {updates,materials};
}

test('outside issue sends the source of this exact project and changes just one stock row', async () => {
  const prior = global.fetch;
  global.fetch = mockIssue();
  try {
    const {updates, materials} = setupIssue([source,{...source,id:26,companyId:3},{...source,id:27,projectId:99},
      {...source,id:28,status:'Аннулирована'},{...source,id:29,items:[{...source.items[0],unit:'кг'}]}]);
    expect(screen.getByLabelText('Накладная на материал «Смесь»')).toHaveValue('25');
    expect(screen.getByRole('option', {name: /П-25 · 16\.12\.2026/})).toBeInTheDocument();
    expect(screen.getByDisplayValue('2026-12-16')).toHaveAttribute('type', 'date');
    const save = screen.getByRole('button',{name:'Передать'});
    await waitFor(()=>expect(save).toBeEnabled());
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(()=>expect(updates).toHaveBeenCalledTimes(1));
    expect(postCalls()).toHaveLength(1);
    expect(JSON.parse(postCalls()[0][1].body)).toMatchObject({
      issueForm:'M11',invoiceId:25,invoiceLineIndex:0,projectId:11,companyId:2,quantity:1,unit:'мешок'});
    expect(updates.mock.calls[0][0](materials).map(m=>m.quantity)).toEqual([0,1,1,1]);
  } finally {global.fetch=prior;}
});

test('two receipts require a choice before posting a transfer',async()=>{
  global.fetch = mockIssue();
  setupIssue([source,{...source,id:26,number:'П-26',supplyDeliveryId:33}]);
  await screen.findByRole('option',{name:/учётка №41/});
  const button = screen.getByRole('button',{name:'Передать'});
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Накладная на материал «Смесь»'),{target:{value:'26'}});
  expect(button).toBeEnabled();
});

test('only server-confirmed recipients are shown; a requester foreman and unlinked personnel cannot be submitted', async()=>{
  global.fetch = mockIssue({ok:true,id:77}, [recipients[1],
    {userId: 55, name:'Прораб',role:'прораб'}, {name:'Без доступа',role:'субподрядчик'}]);
  setupIssue([source], {
    staff:[...staff,{id:333,name:'Без доступа',role:'субподрядчик'}],
    supplyRequests:[{project:'Объект',status:'Новая',createdBy:'Прораб',requestedByRole:'прораб',materialName:'Смесь',unit:'мешок'}],
    newTransfer:{...bag,toPerson:'Без доступа',toPersonRole:'субподрядчик',toUserId:'',notes:'',transferDate:'2026-12-16'},
  });
  await screen.findByRole('option',{name:'Иван Петров (мастер)'});
  const picker = screen.getByRole('combobox',{name:'Кому передать'});
  expect(within(picker).getAllByRole('option')).toHaveLength(2);
  expect(within(picker).queryByRole('option',{name:/Прораб|Без доступа/})).not.toBeInTheDocument();
  expect(picker).toHaveValue('');
  expect(screen.getByRole('button',{name:'Передать'})).toBeDisabled();
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/material-transfers/recipients?project_id=11'),
    {headers:{'X-Company-Id':'2','X-Company-Mode':'company'}});
  expect(postCalls()).toHaveLength(0);
});

test.each([true,false])('recipient loading failure=%s does not fall back to staff when no list is available',async(failed)=>{
  global.fetch = failed ? jest.fn(async()=>({ok:false,status:403,json:async()=>({detail:'Нет доступа'})})) : mockIssue({},[]);
  setupIssue([source]);
  expect(await screen.findByText(failed ? /Не удалось загрузить исполнителей/ : /Нет активных исполнителей с доступом/)).toBeVisible();
  expect(screen.getByRole('combobox',{name:'Кому передать'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Передать'})).toBeDisabled();
  expect(postCalls()).toHaveLength(0);
});

test('a late response from the previous company cannot populate the new project picker', async()=>{
  let resolvePrevious;
  const pending = new Promise(resolve=>{resolvePrevious=resolve;});
  global.fetch = jest.fn((url, options)=>options.headers['X-Company-Id']==='2' ? pending :
    Promise.resolve({ok:true,json:async()=>[recipients[2]]}));
  const props = {showTransferForm:true,companyId:2,projectId:11,invoices:[source]};
  const {rerender} = renderPanel(props);
  rerender(panelElement({...props,companyId:3,projectId:12,invoices:[{...source,companyId:3,projectId:12}]}));
  await screen.findByRole('option',{name:'Подрядчик (субподрядчик)'});
  await act(async()=>{resolvePrevious({ok:true,json:async()=>[recipients[1]]});});
  const picker = screen.getByRole('combobox',{name:'Кому передать'});
  expect(within(picker).queryByRole('option',{name:'Иван Петров (мастер)'})).not.toBeInTheDocument();
  expect(picker).toHaveValue('');
  expect(screen.getByRole('button',{name:'Передать'})).toBeDisabled();
});

const pendingTransfer={...transfers[0],signed:false,projectId:11,companyId:2,fromLocation:'Объект'};
const setupPending = (overrides={}) => {
  const update=jest.fn(), refresh=jest.fn(), stock=jest.fn();
  const view=renderPanel({projectId:11,companyId:2,materialTransfers:[pendingTransfer],
    user:{id:41,name:'Иван Петров',role:'мастер'},setMaterialTransfers:update,
    setMaterials:stock, refreshData:refresh,...overrides});
  return {update,refresh,stock,view};
};
const originalFetch=global.fetch;
afterEach(()=>{ global.fetch=originalFetch; jest.restoreAllMocks(); });

test('same name does not authorize another account to sign or cancel',()=>{
  setupPending({user:{id:42,name:'Иван Петров',role:'мастер'}});
  expect(screen.queryByText('Подписать')).toBeNull();
  expect(screen.queryByLabelText(/Удалить неподписанную/)).toBeNull();
});

test.each([{ok:false},{ok:true,error:'Отказ'},{}])('signing needs explicit confirmation %j',async result=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>result}));
  const {update}=setupPending();
  const sign=screen.getByText('Подписать');
  fireEvent.click(sign);
  fireEvent.click(sign);
  await screen.findByRole('alert');
  expect(update).not.toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('one confirmed signature updates the exact transfer only',async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({ok:true})}));
  const {update}=setupPending();
  fireEvent.click(screen.getByText('Подписать'));
  await waitFor(()=>expect(update).toHaveBeenCalledTimes(1));
  const other={...pendingTransfer,companyId:3};
  expect(update.mock.calls[0][0]([pendingTransfer,other]).map(t=>t.signed)).toEqual([true,false]);
});

test('cancellation asks once and reloads actual stock instead of crediting every same-name row',async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({ok:true})}));
  const confirm=jest.spyOn(dialogs,'confirmAction').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const {update,stock,refresh}=setupPending({user:{id:19,role:'кладовщик'}});
  expect(screen.queryByText('Подписать')).toBeNull();
  const cancel=screen.getByLabelText(/Удалить неподписанную/);
  fireEvent.click(cancel);
  await waitFor(()=>expect(cancel).toBeEnabled());
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(cancel);
  fireEvent.click(cancel);
  await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][1].method).toBe('DELETE');
  expect(global.fetch.mock.calls[0][1].headers['X-Company-Id']).toBe('2');
  expect(stock).not.toHaveBeenCalled();
  expect(update.mock.calls[0][0]([pendingTransfer,{...pendingTransfer,id:4}]).map(t=>t.id)).toEqual([4]);
});

test('an incomplete issue response blocks a second POST until the journal has been checked', async()=>{
  global.fetch=mockIssue({ok:true});
  const {updates}=setupIssue([source]);
  const send=screen.getByRole('button',{name:'Передать'});
  await waitFor(()=>expect(send).toBeEnabled());
  fireEvent.click(send);
  const check=await screen.findByLabelText(/Сверил журнал/);
  expect(send).toBeDisabled();
  expect(updates).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(postCalls()).toHaveLength(1);
  fireEvent.click(check);
  expect(send).toBeEnabled();
});

test('вид выдачи можно изменить, при смене получателя предлагается новый вид',async()=>{
  const setNewTransfer=jest.fn();
  global.fetch=mockIssue();
  const contractor={name:'Подрядчик',id:900,accessUserId:45,role:'субподрядчик'};
  const props={showTransferForm:true,setNewTransfer,staff:[...staff,contractor],companyId:2,projectId:11,invoices:[source]};
  const {unmount}=renderPanel(props);
  const select=screen.getByLabelText('Вид выдачи');
  expect(select).toHaveValue('M11');
  fireEvent.change(select,{target:{value:'M15'}});
  const changed=setNewTransfer.mock.calls.at(-1)[0]({});
  expect(changed.issueForm).toBe('M15');
  await screen.findByRole('option',{name:'Подрядчик (субподрядчик)'});
  fireEvent.change(screen.getByRole('combobox',{name:'Кому передать'}),{target:{value:'user:45'}});
  const selected=setNewTransfer.mock.calls.at(-1)[0]({...changed,issueForm:'M11'});
  expect(selected.issueForm).toBeUndefined();
  unmount();
  renderPanel({...props,newTransfer:{...bag,...selected,notes:'',transferDate:'2026-12-01'}});
  await screen.findByRole('option',{name:'Подрядчик (субподрядчик)'});
  expect(screen.getByLabelText('Вид выдачи')).toHaveValue('M15');
});

test('кнопка печати и заголовок соответствуют сохранённому виду выдачи',()=>{
  const showPreview=jest.fn();
  renderPanel({showPreview,buildM15Content:t=>'doc'+t.id,materialTransfers:[
    {...transfers[0],issuePartySnapshot:{documentKind:'materialIssueM11'}},
    {...transfers[1],issuePartySnapshot:{documentKind:'materialIssueM15'}},
  ]});
  fireEvent.click(screen.getByRole('button',{name:/Печать М-11/}));
  fireEvent.click(screen.getByRole('button',{name:/Печать М-15/}));
  expect(showPreview.mock.calls).toEqual([['doc1','М-11 № 1'],['doc2','М-15 № 2']]);
});

test('явный выбор М-15 передаётся серверу, печать доступна по возвращённому снимку',async()=>{
  const prior=global.fetch;
  const snapshot={documentKind:'materialIssueM15',document:{transferId:77}};
  const setMaterialTransfers=jest.fn();
  global.fetch=mockIssue({ok:true,id:77,issuePartySnapshot:snapshot});
  try {
    setupIssue([source],{setMaterialTransfers,newTransfer:{...bag,toPerson:'Иван Петров',toUserId:41,
      toPersonRole:'мастер',issueForm:'M15',notes:'',transferDate:'2026-12-16'}});
    const send = screen.getByRole('button',{name:'Передать'});
    await waitFor(()=>expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(()=>expect(setMaterialTransfers).toHaveBeenCalledTimes(1));
    expect(JSON.parse(postCalls()[0][1].body).issueForm).toBe('M15');
    expect(setMaterialTransfers.mock.calls[0][0]([])[0]).toMatchObject({id:77,issuePartySnapshot:snapshot});
  } finally {global.fetch=prior;}
});

test('если сервер не вернул снимок новой выдачи, печать ждёт обновления журнала',()=>{
  renderPanel({materialTransfers:[{...transfers[0],issueForm:'M11',signed:false}]});
  expect(screen.getByText('Обновите журнал для печати')).toBeVisible();
  expect(screen.queryByRole('button',{name:/Печать/})).not.toBeInTheDocument();
});
