import React from 'react';
import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import { shipmentLimits, supplierOrders } from './supplierOrderProjection';
import SupplierCabinetPage from './SupplierCabinetPage';
function Cabinet({send, paymentTerms='Постоплата', paidAmount=0, invoiceStatus='На утверждении', deliveryWarehouseTarget='object', supplierTab='requests'}) {
 const [shippingOfferId,setShippingOfferId]=React.useState(null);
 const [shipmentForm,setShipmentForm]=React.useState({});
 return <SupplierCabinetPage API="/api" C={{}} badge={()=>({})} user={{id:7,role:'поставщик'}} supplierTab={supplierTab} suppliers={[]} supplierRequisites={{}}
  supplierOffers={[{id:70,requestId:879,companyId:1,supplierId:158,status:'Утверждено',paymentTerms,totalPrice:526000}]}
  supplyRequests={[{id:879,companyId:1,companyName:'ООО Заказчик',materialName:'Кабель',quantity:2,unit:'м',workPackage:'Основная',project:'Тест',deliveryWarehouseTarget,deliveryAddress:'Кисловодск, ул. Школьная, 4',contactName:'Иван'}]}
  supplyDeliveries={invoiceStatus ? [{id:16,offerId:70,requestId:879,companyId:1,supplierId:158,materialName:'Кабель',unit:'м',workPackage:'Основная',shippedQuantity:1,receivedQuantity:1,status:'Принято',deliveryWarehouseTarget,project:'Тест'}] : []}
  supplierInvoices={invoiceStatus ? [{id:144,offerId:70,requestId:879,companyId:1,supplierId:158,status:invoiceStatus,amount:263000,paidAmount}] : []}
  parseSupplyItems={r=>[r]} shippingOfferId={shippingOfferId} setShippingOfferId={setShippingOfferId} shipmentForm={shipmentForm} setShipmentForm={setShipmentForm}
  createShipmentFromOffer={send} />;
}
it('offers remaining quantity on the same KP and prevents a double click',async()=>{
 window.history.replaceState({},'', '/app?supplyRequestId=879');
 Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID:()=> '12345678-1234-4234-8234-123456789012'}});
 let resolve;const send=jest.fn(()=>new Promise(r=>{resolve=r;}));
 render(<Cabinet send={send}/>);
 expect(screen.queryByRole('button',{name:/Выставить счёт/})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:/Отгрузить остаток/}));
 expect(screen.getAllByText(/Кисловодск, ул. Школьная, 4/)).toHaveLength(2);
 expect(screen.getByText(/ООО Заказчик · Склад объекта «Тест»/)).toBeInTheDocument();
 expect(screen.getByLabelText('Отгрузить: Кабель')).toHaveValue(1);
 const submit=screen.getByRole('button',{name:'Отгрузить'});
 fireEvent.click(submit);fireEvent.click(submit);
 expect(send).toHaveBeenCalledTimes(1);
 resolve(true);
 await waitFor(()=>expect(screen.getByRole('button',{name:'Отгрузить'})).not.toBeDisabled());
 window.history.replaceState({},'', '/app');
});
it('shows the request delivery warehouse in the shipment form',()=>{
 window.history.replaceState({},'', '/app?supplyRequestId=879');
 render(<Cabinet send={jest.fn()} deliveryWarehouseTarget="main"/>);
 fireEvent.click(screen.getByRole('button',{name:/Отгрузить остаток/}));
 expect(screen.getByText('ООО Заказчик · Основной склад')).toBeInTheDocument();
 window.history.replaceState({},'', '/app');
});

it('shows the explicit main warehouse in supplier deliveries',()=>{
 render(<Cabinet supplierTab="deliveries" deliveryWarehouseTarget="main"/>);
 expect(screen.getByText(/Основной склад/)).toBeInTheDocument();
 expect(screen.queryByText(/🏗 Тест/)).not.toBeInTheDocument();
});

it('allows shipment before a bank payment when the supplier grants deferral',()=>{
 window.history.replaceState({},'', '/app?supplyRequestId=879');
 render(<Cabinet send={jest.fn()} paymentTerms="Предоплата 100%" invoiceStatus="Утверждён" paidAmount={0}/>);
 expect(screen.queryByText(/дождитесь фактической оплаты счёта/)).not.toBeInTheDocument();
 const ship=screen.getByRole('button',{name:'🚚 Отгрузить остаток'});
 expect(ship).not.toBeDisabled();
 fireEvent.click(ship);
 expect(screen.getByLabelText('Отгрузить: Кабель')).toHaveValue(1);
 window.history.replaceState({},'', '/app');
});

it('blocks an excess immediately and accepts a corrected partial amount',()=>{
 window.history.replaceState({},'', '/app?supplyRequestId=879');
 const send=jest.fn();
 render(<Cabinet send={send}/>);
 fireEvent.click(screen.getByRole('button',{name:/Отгрузить остаток/}));
 const field=screen.getByLabelText('Отгрузить: Кабель');
 const submit=screen.getByRole('button',{name:'Отгрузить'});
 fireEvent.change(field,{target:{value:'2'}});
 expect(screen.getByRole('alert')).toHaveTextContent('Можно отгрузить не больше 1 м');
 expect(field).toHaveAttribute('aria-invalid','true');
 fireEvent.click(submit);
 expect(send).not.toHaveBeenCalled();
 for(const value of ['0','-1','','0.12345']) {
  fireEvent.change(field,{target:{value}});
  expect(submit).toBeDisabled();
 }
 fireEvent.change(field,{target:{value:'0.5'}});
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 expect(submit).toBeEnabled();
 window.history.replaceState({},'', '/app');
});

it('checks the latest remaining quantities by material when a shipment is already open',()=>{
 const cable={materialName:'Кабель',unit:'м',toShip:4,shippedQuantity:'4'};
 const pipe={materialName:'Труба',unit:'м',toShip:2,shippedQuantity:'0'};
 const order={lines:[pipe,cable],documents:[{status:'Утверждён'}]};
 expect(shipmentLimits([cable,pipe],order).blocked).toBe(false);
 expect(shipmentLimits([cable,pipe],{...order,lines:[pipe,{...cable,toShip:3}]}).blocked).toBe(true);
 expect(shipmentLimits([cable,pipe],{...order,review:true}).blocked).toBe(true);
 expect(shipmentLimits([cable,pipe],{...order,documents:[]}).blocked).toBe(true);
});

it('shows the main warehouse for a supplier invoice linked to a main-warehouse delivery',()=> {
  render(<SupplierCabinetPage
    API="/api"
    C={{}}
    badge={() => ({})}
    user={{id:7,role:'поставщик',name:'Поставщик'}}
    supplierTab="documents"
    suppliers={[]}
    supplierRequisites={{}}
    supplierInvoices={[{
      id:316,
      companyId:1,
      supplierId:158,
      supplierName:'Поставщик',
      projectName:'[ТС-01] Школа №1 — Капремонт',
      deliveryWarehouseTarget:'main',
      invoiceNumber:'УПД-316',
      invoiceDate:'2026-12-31',
      amount:10,
      status:'На утверждении',
    }]}
    supplierOffers={[]}
    supplyRequests={[]}
    supplyDeliveries={[]}
    invoices={[]}
    loadAll={jest.fn()}
    setNewSupplierInvoice={jest.fn()}
    newSupplierInvoice={{}}
    listSearch=""
    setListSearch={jest.fn()}
    matchSearch={(value,...fields)=>!value || fields.some(field=>String(field||'').includes(value))}
  />);
  expect(screen.getByText(/Основной склад/)).toBeInTheDocument();
  expect(screen.queryByText(/Склад объекта «\[ТС-01\] Школа №1/)).not.toBeInTheDocument();
});

it('uses server precision per stored line and preserves the exact remaining shipment',()=>{
 const request={id:1,companyId:2,materialName:'Кабель',unit:'м'};
 const offer={id:4,requestId:1,companyId:2,status:'Утверждено'};
 const documents=[{offerId:4,companyId:2,status:'Утверждён'}];
 const project=(amounts,deliveries=[])=>supplierOrders([{
  ...request,items:amounts.map(quantity=>({materialName:'Кабель',unit:'м',quantity})),
 }],[offer],deliveries,documents)[0];
 const order=project(['1.12345',0.00005],[{
  offerId:4,companyId:2,materialName:'Кабель',unit:'м',status:'В пути',shippedQuantity:0.0001,
 }]);
 const line=order.lines[0];
 expect(line).toMatchObject({ordered:1.1236,toShip:1.1235});
 expect(shipmentLimits([{...line,shippedQuantity:String(line.toShip)}],order).blocked).toBe(false);
 expect(shipmentLimits([{...line,shippedQuantity:'1.1236'}],order).blocked).toBe(true);
 expect(project([1.00115]).lines[0].toShip).toBe(1.0012);
 expect(project(['0.00004']).review).toBe(true);
});

it('groups the status, invoice action and disabled shipment with its explanation before invoicing',()=>{
 const previous=window.location.href;
 window.history.replaceState({},'', '/app?supplyRequestId=879');
 try {
  const {rerender}=render(<Cabinet invoiceStatus={null}/>);
  const actions=()=>within(screen.getByRole('group',{name:'Счёт и отгрузка'}));
  expect(actions().getByText('Ожидает отгрузки')).toBeVisible();
  expect(actions().getByRole('button',{name:/Выставить счёт/})).toBeEnabled();
  expect(actions().getByText('Сначала выставьте счёт')).toBeVisible();
  expect(actions().getByRole('button',{name:/Отгрузить/})).toBeDisabled();
  rerender(<Cabinet/>);
  expect(actions().queryByText('Сначала выставьте счёт')).not.toBeInTheDocument();
  expect(actions().getByRole('button',{name:/Отгрузить остаток/})).toBeEnabled();
 } finally {
  window.history.replaceState({},'',previous);
 }
});
