import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SupplyPage from './SupplyPage';

jest.mock('../features/participant-support/MyParticipantTickets', () => () => null);
const scope = { companyId:2, supplierId:7, offerId:5, requestId:3 };
const invoice = { ...scope, id:10, deliveryId:22, invoiceNumber:'Т-1', projectName:'Парк', supplierName:'Завод',
  amount:500, paidAmount:500, status:'Оплачен' };
const item = { materialName:'Кабель', quantity:100, unit:'м' };
const props = {
  C:{}, badge:()=>({}), user:{id:1, role:'снабженец'}, supplyTab:'invoices',
  companyContext:{mode:'company', selectedCompanyId:2}, expandedProject:'sup-Парк',
  matchSearch:()=>true, listSearch:'', setListSearch:jest.fn(), suppliers:[], projects:[],
  supplierInvoices:[invoice], supplyRequests:[{id:3, companyId:2, items:[item]}],
  supplierOffers:[{...scope, id:5, status:'Утверждено', deliveryDays:4}],
};
function delivery(id, address, shippedQuantity, receivedQuantity, extra={}) {
  return {...scope, id, materialName:item.materialName, unit:'м', plannedQuantity:100,
    shippedQuantity, receivedQuantity, status:'Принято',
    documentParties:{...scope, deliveryId:id, sourceInvoiceId:10, reviewRequired:false,
      consignee:{companyName:'Участок '+id, deliveryAddress:address}}, ...extra};
}
const open = () => fireEvent.click(screen.getByText(/Заявка №3 · Поставки по КП №5/));

it('shows both addresses despite a single projected deliveryId and counts the order only once', () => {
  const first = delivery(21,'Корпус А',60,60);
  const second = delivery(22,'Корпус Б',40,15,{status:'Проблема',qualityStatus:'Недостача'});
  const {rerender} = render(<SupplyPage {...props} supplyDeliveries={[first,second]}/>);
  open();
  expect(screen.getByText('Срок по КП · 4 дн.')).toBeVisible();
  const rows = screen.getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent('Участок 21 · Корпус А');
  expect(rows[0]).toHaveTextContent('Отгружено 60 м · Принято 60 м · Осталось принять 0 м');
  expect(rows[1]).toHaveTextContent('Участок 22 · Корпус Б');
  expect(rows[1]).toHaveTextContent('Отгружено 40 м · Принято 15 м · Осталось принять 25 м');
  expect(rows[1]).toHaveTextContent('Недостача · Требует сверки');
  expect(screen.queryByText(/Осталось по заказу/)).toBeNull();
  expect(screen.getByText(/Итог по заказу требует сверки/)).toBeVisible();
  rerender(<SupplyPage {...props} supplyDeliveries={[first,{...second,claimResolved:true}]}/>);
  expect(screen.getByText(/Заказано 100 м · Принято 75 м · Осталось по заказу 25 м/)).toBeVisible();
  expect(screen.getByText('Завод · № Т-1')).toBeVisible();
  rerender(<SupplyPage {...props} supplyDeliveries={[first,delivery(22,'Корпус Б',40,40)]}/>);
  expect(screen.getByText(/Заказано 100 м · Принято 100 м · Осталось по заказу 0 м/)).toBeVisible();
});

it('ignores unrelated companies, suppliers, requests and offers, including on company change', () => {
  const deliveries = [delivery(21,'Свой адрес',20,20), ...Object.keys(scope).map((key,i) =>
    delivery(30+i,'Чужой адрес',40,40,{[key]:99, documentParties:null, project:'Чужой объект'}))];
  const {rerender} = render(<SupplyPage {...props} supplyDeliveries={deliveries}/>);
  open();
  expect(screen.getByText(/Свой адрес/)).toBeVisible();
  expect(screen.queryByText(/Чужой/)).toBeNull();
  expect(screen.getByText(/Осталось по заказу 80 м/)).toBeVisible();
  rerender(<SupplyPage {...props} companyContext={{mode:'company',selectedCompanyId:9}} supplyDeliveries={deliveries}/>);
  expect(screen.queryByText(/Свой адрес/)).toBeNull();
});

it('does not attribute ambiguous, mismatched or unverified shipments to an invoice', () => {
  const deliveries = [delivery(21,'Точно',10,10), delivery(22,'Без привязки',40,40,{documentParties:null,project:'Другой объект'})];
  for (const change of [{sourceInvoiceId:11},{deliveryId:900},{reviewRequired:true}]) {
    const row = delivery(30+deliveries.length,'Скрытый адрес',5,5);
    Object.assign(row.documentParties,change);
    deliveries.push(row);
  }
  render(<SupplyPage {...props} supplyDeliveries={deliveries}
    supplierInvoices={[invoice,{...invoice,id:11,projectName:'Другой объект'}]}/>);
  open();
  expect(screen.getByText(/Точно/)).toBeVisible();
  expect(screen.queryByText(/Скрытый адрес/)).toBeNull();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText(/Общий остаток не показан/)).toBeVisible();
});

it('distinguishes a missing receipt, a rejection and an unknown accepted quantity', () => {
  const rows = [delivery(21,'В пути',0.3,0,{status:'В пути'}),delivery(22,'Брак',5,5,{qualityStatus:'Брак'}),
    delivery(23,'Нет данных',3,null), delivery(24,'Часть',0.3,0.1)];
  render(<SupplyPage {...props} supplyDeliveries={rows}/>);
  open();
  const list = screen.getAllByRole('listitem');
  expect(list[0]).toHaveTextContent('Принято 0 м · Осталось принять 0,3 м');
  expect(list[1]).toHaveTextContent('Принято 0 м · Осталось принять 5 м');
  expect(within(list[2]).getByText('Нужно уточнить количество')).toBeVisible();
  expect(list[3]).toHaveTextContent('Осталось принять 0,2 м');
  expect(screen.queryByText(/Осталось по заказу/)).toBeNull();
});

it('counts accepted replacements once and keeps the rejected batch separate', () => {
  const rejected = delivery(21,'Пункт А',100,100,{status:'Проблема',qualityStatus:'Брак',claimResolved:true});
  const replacement = delivery(22,'Пункт А',100,100,{replacementClaimId:9});
  render(<SupplyPage {...props} supplyDeliveries={[rejected,replacement]}/>);
  open();
  expect(screen.getByText(/Заказано 100 м · Принято 100 м · Осталось по заказу 0 м/)).toBeVisible();
  expect(screen.getByText(/Не принято из партии 100 м/)).toBeVisible();
  expect(screen.getByText(/Замена №22/)).toBeVisible();
});

it('labels offer-only shipments and never assigns them to either of two invoices', () => {
  const rows = [delivery(21,'А',60,60,{documentParties:null,project:'Север'})];
  const {rerender} = render(<SupplyPage {...props} supplyDeliveries={rows}/>);
  open();
  expect(screen.getByText(/Показаны отгрузки по КП/)).toBeVisible();
  expect(screen.getByText('Север')).toBeVisible();
  rerender(<SupplyPage {...props} supplyDeliveries={rows}
    supplierInvoices={[invoice,{...invoice,id:11,projectName:'Другой проект'}]}/>);
  expect(screen.queryByText('Север')).toBeNull();
  expect(screen.queryByText(/Осталось по заказу/)).toBeNull();
});

it('does not multiply receipts on a duplicated delivery or invent a balance from missing shipments', () => {
  const row = delivery(21,'Корпус А',60,60);
  const {rerender} = render(<SupplyPage {...props} supplyDeliveries={[row,row]}/>);
  open();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.queryByText(/Осталось по заказу/)).toBeNull();
  rerender(<SupplyPage {...props} supplyDeliveries={[]}/>);
  expect(screen.getByText('Нет доступных поставок по этому заказу.')).toBeVisible();
  expect(screen.queryByText(/Осталось по заказу/)).toBeNull();
});

it.each([{unit:'шт'}, {workPackage:'Иной раздел'}])('keeps shipment facts without an unreliable order balance for %o', extra => {
  render(<SupplyPage {...props} supplyDeliveries={[delivery(21,'Корпус А',100,100,extra)]}/>);
  open();
  expect(screen.getByRole('listitem')).toHaveTextContent('Принято 100');
  expect(screen.queryByText(/Осталось по заказу/)).toBeNull();
  expect(screen.getByText(/Итог по заказу требует сверки/)).toBeVisible();
});
