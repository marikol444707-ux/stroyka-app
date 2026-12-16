import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ProjectMaterialsTransferPanel from './ProjectMaterialsTransferPanel';
import { TransferRecipientSelect } from './materials/ProjectMaterialsTransferParts';

const staff = [
  {id: 901, accessUserId: 42, name: 'Иван Петров', role: 'мастер'},
  {id: 902, accessUserId: 41, name: 'Иван Петров', role: 'мастер'},
];
const transfers = [
  {id: 1, projectName: 'Объект', toPerson: 'Иван Петров', toUserId: 41, materialName: 'Кабель', unit: 'м', quantity: 10, signed: true},
  {id: 2, projectName: 'Объект', toPerson: 'Иван Петров', toUserId: 42, materialName: 'Кабель', unit: 'м', quantity: 20, signed: true},
];

function renderPanel(overrides = {}) {
  return render(<ProjectMaterialsTransferPanel
    projectName="Объект" C={{}} inp={{}} user={{name: 'Кладовщик'}} staff={staff}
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
  />);
}

test('table balances distinguish same-name recipients by transfer user ID', () => {
  renderPanel();
  const rows = screen.getAllByRole('row').slice(1);
  expect(within(rows[0]).getAllByRole('cell')[4]).toHaveTextContent('7 м');
  expect(within(rows[1]).getAllByRole('cell')[4]).toHaveTextContent('13 м');
});

test('form balance follows the selected user instead of the first same-name staff row', () => {
  renderPanel({showTransferForm: true});
  expect(screen.getByText('У получателя: 7 м')).toBeInTheDocument();
});

test('recipient selection sends the linked account ID rather than the staff primary ID', () => {
  const setNewTransfer = jest.fn();
  render(<TransferRecipientSelect staff={staff} newTransfer={{toPerson: '', toUserId: ''}}
    requesterOptions={{requesters: [], requesterNames: new Set()}} setNewTransfer={setNewTransfer}/>);
  const options = screen.getAllByRole('option');
  expect(options.map(option => option.value)).toEqual(['', 'user:42', 'user:41']);
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'user:41'}});
  expect(setNewTransfer.mock.calls[0][0]({})).toMatchObject({toUserId: 41, toPerson: 'Иван Петров'});
});

test('unlinked staff remain name-only recipients without inventing a user ID', () => {
  const setNewTransfer = jest.fn();
  render(<TransferRecipientSelect staff={[{id: 999, name: 'Пётр Сидоров', role: 'мастер'}]}
    newTransfer={{toPerson: '', toUserId: ''}} requesterOptions={{requesters: [], requesterNames: new Set()}}
    setNewTransfer={setNewTransfer}/>);
  expect(screen.getByRole('option', {name: 'Пётр Сидоров (мастер)'})).toHaveValue('Пётр Сидоров');
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'Пётр Сидоров'}});
  expect(setNewTransfer.mock.calls[0][0]({})).toMatchObject({toUserId: '', toPerson: 'Пётр Сидоров'});
});

const bag = {materialName:'Смесь', quantity:1, unit:'мешок', workPackage:'Основная'};
const source = {id:25, companyId:2, projectId:11, project:'Объект', number:'П-25', date:'2026-12-16',
  status:'Принята', sourceType:'supply_delivery', supplyDeliveryId:32,
  items:[{...bag, invoiceLineIndex:0, outsideEstimate:true}]};
function setupIssue(invoices) {
  const updates = jest.fn();
  const materials = [{...bag,name:bag.materialName,companyId:2,projectId:11,project:'Объект'},
    {...bag,name:bag.materialName,companyId:3,projectId:11,project:'Объект'},
    {...bag,name:bag.materialName,companyId:2,projectId:12,project:'Объект'},
    {...bag,name:bag.materialName,unit:'кг',companyId:2,projectId:11,project:'Объект'}];
  renderPanel({showTransferForm:true, companyId:2, projectId:11, invoices, materials,
    newTransfer:{...bag,toPerson:'Иван Петров',toUserId:41,toPersonRole:'мастер',notes:'',transferDate:'2026-12-16'},
    setMaterials:updates,setMaterialTransfers:jest.fn(),setShowTransferForm:jest.fn()});
  return {updates,materials};
}

test('outside issue sends the source of this exact project and changes just one stock row', async () => {
  const prior = global.fetch;
  global.fetch = jest.fn(async()=>({ok:true,json:async()=>({ok:true,id:77})}));
  try {
    const {updates, materials} = setupIssue([source,{...source,id:26,companyId:3},{...source,id:27,projectId:99},
      {...source,id:28,status:'Аннулирована'},{...source,id:29,items:[{...source.items[0],unit:'кг'}]}]);
    expect(screen.getByLabelText('Накладная на материал «Смесь»')).toHaveValue('25');
    const save = screen.getByRole('button',{name:'Передать'});
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(()=>expect(updates).toHaveBeenCalledTimes(1));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({
      invoiceId:25,invoiceLineIndex:0,projectId:11,companyId:2,quantity:1,unit:'мешок'});
    expect(updates.mock.calls[0][0](materials).map(m=>m.quantity)).toEqual([0,1,1,1]);
  } finally {global.fetch=prior;}
});

test('two receipts require a choice before posting a transfer',()=>{
  setupIssue([source,{...source,id:26,number:'П-26',supplyDeliveryId:33}]);
  const button = screen.getByRole('button',{name:'Передать'});
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Накладная на материал «Смесь»'),{target:{value:'26'}});
  expect(button).toBeEnabled();
});
