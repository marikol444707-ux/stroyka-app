import React, {useState} from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import SupplierCabinetPage from './SupplierCabinetPage';
import {parseSupplyItems} from '../../utils/supplyUtils';

const assigned = {materialName:'Штукатурка', quantity:10, unit:'мешок', workPackage:'Отделка'};
const request = {id:889, projectName:'Учебный объект', materialName:'Штукатурка', quantity:10, unit:'мешок'};

function Cabinet({scoped}) {
  const [respondingOfferId, setRespondingOfferId] = useState(null);
  const [newKpResponse, setNewKpResponse] = useState({});
  const offer = {id:17, requestId:889, status:'Ожидает ответа', supplierId:7,
    ...(scoped && {requestedItemsJson:JSON.stringify([assigned])})};
  return <SupplierCabinetPage API="/api" C={{}} user={{id:1, role:'поставщик', name:'QA'}}
    suppliers={[{id:7, userId:1, name:'Учебный поставщик'}]} supplierRequisites={{}} setSupplierRequisites={() => {}}
    supplierTab="requests" inboxState={{status:'ready'}} supplyRequests={[request]} supplierOffers={[offer]}
    parseSupplyItems={parseSupplyItems} notify={() => {}} refreshData={async () => {}}
    {...{respondingOfferId, setRespondingOfferId, newKpResponse, setNewKpResponse}} />;
}

const originalFetch = global.fetch;
beforeEach(() => { Object.defineProperty(window, 'crypto', {configurable:true, value:{randomUUID:() => '12345678-1234-4234-8234-123456789012'}}); });
afterEach(() => { global.fetch = originalFetch; window.history.replaceState({}, '', '/'); jest.restoreAllMocks(); });

it.each([true, false])('submits the single-price supplier form (assigned: %s)', async scoped => {
  global.fetch = jest.fn(async () => ({ok:true, json:async () => ({id:17, status:'Получено'})}));
  render(<Cabinet scoped={scoped}/>);
  fireEvent.click(await screen.findByRole('button', {name:'Открыть заявку №889'}));
  fireEvent.click(screen.getByRole('button', {name:/Отправить КП/}));
  const [price, days] = screen.getAllByRole('spinbutton');
  fireEvent.change(price, {target:{value:'400'}});
  fireEvent.change(days, {target:{value:'2'}});
  fireEvent.click(screen.getByRole('button', {name:'Отправить КП', exact:true}));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/supplier-offers/17', expect.anything()));
  const body = JSON.parse(global.fetch.mock.calls.find(([url]) => url === '/api/supplier-offers/17')[1].body);
  expect(body).toMatchObject({action:'respond', pricePerUnit:400, deliveryDays:2});
  if (scoped) expect(body.itemsKp).toEqual([{...assigned, pricePerUnit:400}]);
  else {
    expect(body.itemsKp).toBeUndefined();
    expect(body).toMatchObject({quantity:10, totalPrice:4000});
  }
});
