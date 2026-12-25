import { invoiceDelivery, invoiceShipments, shipmentLimits, supplierOrders } from './supplierOrderProjection';
const request={id:1,companyId:2,items:[{materialName:'Кабель',unit:'м',quantity:10},{materialName:'Крепёж',unit:'шт',quantity:5}]};
const offer={id:4,requestId:1,companyId:2,supplierId:3,status:'Утверждено'};
const delivery={id:7,offerId:4,requestId:1,companyId:2,supplierId:3,materialName:'Кабель',unit:'м',shippedQuantity:6,receivedQuantity:4,status:'Принято'};
it('replacement keeps original unshipped balance and rejected goods are not accepted',()=>{
 const scoped={...offer,awardedItemsJson:JSON.stringify([request.items[0]])};
 const rejected={...delivery,shippedQuantity:6,receivedQuantity:6,qualityStatus:'Брак',status:'Проблема',claimResolved:true};
 const replacement={...delivery,id:8,shippedQuantity:6,receivedQuantity:6,qualityStatus:'Принято',replacementClaimId:9};
 const order=supplierOrders([request],[scoped],[rejected,replacement],[])[0];
 expect(order.review).toBe(false);
 expect(order.lines[0]).toMatchObject({shipped:6,received:6,toShip:4,toReceive:4});
});
it('uses only awarded lines for each supplier order',()=>{
 const scoped={...offer,awardedItemsJson:JSON.stringify([request.items[0]])};
 const order=supplierOrders([request],[scoped],[{...delivery,shippedQuantity:10,receivedQuantity:10}],[])[0];
 expect(order.lines).toHaveLength(1);expect(order.status).toBe('Принято полностью');
});
it('keeps partial orders open and separates each material quantity',()=>{
 const [order]=supplierOrders([request],[offer],[delivery],[]);
 expect(order.status).toBe('Частично принято');
 expect(order.lines[0]).toMatchObject({ordered:10,shipped:6,received:4,toShip:4,toReceive:6,inTransit:0});
 expect(order.lines[1]).toMatchObject({ordered:5,shipped:0,received:0,toShip:5,toReceive:5});
});
it('excludes unselected offers and foreign invoice/delivery identities',()=>{
 expect(supplierOrders([request],[{...offer,status:'Отозвано'}],[],[])).toEqual([]);
 const [order]=supplierOrders([request],[offer],[{...delivery,companyId:9}],[{id:8,offerId:4,companyId:9}]);
 expect(order.status).toBe('Требует сверки');expect(order.documents).toEqual([]);
});
it('does not confuse units or call shipped goods received',()=>{
 const [order]=supplierOrders([request],[offer],[{...delivery,status:'Отгружено',receivedQuantity:0}],[]);
 expect(order.lines[0].inTransit).toBe(6);expect(order.lines[0].toReceive).toBe(10);
 const [bad]=supplierOrders([request],[offer],[{...delivery,unit:'шт'}],[]);
 expect(bad.status).toBe('Требует сверки');
});
it('closes only fully accepted lines and flags unknown shipment states',()=>{
 const shipments=[{...delivery,shippedQuantity:10,receivedQuantity:10},{...delivery,id:8,materialName:'Крепёж',unit:'шт',shippedQuantity:5,receivedQuantity:5}];
 expect(supplierOrders([request],[offer],shipments,[])[0].status).toBe('Принято полностью');
 expect(supplierOrders([request],[offer],shipments.map(d=>({...d,status:'Отменено'})),[])[0].status).toBe('Требует сверки');
});
it('marks malformed historic lines for review instead of crashing or showing completion',()=>{
 const [order]=supplierOrders([{...request,items:[null,{materialName:'Неизвестно',quantity:null}]}],[offer],[],[]);
 expect(order.status).toBe('Требует сверки');expect(order.lines).toEqual([]);
});

it('never unlocks shipment with another company’s invoice or an inconsistent delivery', () => {
  const item = { ...request.items[0], shippedQuantity: 1 };
  const invoice = { id: 81, offerId: 4, requestId: 1, companyId: 2, supplierId: 3, status: 'Утверждён' };
  const foreign = { ...invoice, id: 82, companyId: 9 };
  const check = (deliveries, invoices) => {
    const [order] = supplierOrders([request], [offer], deliveries, invoices);
    return shipmentLimits([item], order).blocked;
  };
  expect(check([delivery], [foreign])).toBe(true);
  expect(check([{ ...delivery, companyId: 9 }], [invoice])).toBe(true);
  expect(check([delivery], [invoice, foreign])).toBe(false);
});

it('separates physical returns from fulfilment and never reopens shipped units', () => {
 const scoped={...offer,awardedItemsJson:JSON.stringify([request.items[0]])};
 const bill={...offer,id:21,offerId:4,status:'Оплачен'};
 const order=(first,second)=>supplierOrders([request],[scoped],[
  {...delivery,receivedQuantity:6,returnedToSupplierQuantity:first},
  {...delivery,id:8,shippedQuantity:4,returnedToSupplierQuantity:second}
 ],[bill])[0];
 const partial=order(1.25,0);
 expect(partial.status).toBe('Частичный возврат');
 expect(partial.lines[0]).toMatchObject({received:10,returned:1.25,netReceived:8.75,toShip:0,toReceive:0});
 const full=order(6,4);
 expect(full.status).toBe('Возвращено полностью');
 expect(full.lines[0].netReceived).toBe(0);
 for (const row of [partial,full]) {
  expect(shipmentLimits([{...delivery,shippedQuantity:1}],row).lines[0].error).toMatch(/не больше 0/);
 }
 expect(order(0,5).review).toBe(true);
 expect(order(-1,0).review).toBe(true);
});

it('keeps gross return history after a completed replacement and restores net received', () => {
 const scoped={...offer,awardedItemsJson:JSON.stringify([request.items[0]])};
 const bill={...offer,id:21,offerId:4,status:'Оплачен'};
 const replaced=supplierOrders([request],[scoped],[
  {...delivery,shippedQuantity:10,receivedQuantity:10,returnedToSupplierQuantity:2,replacedToSupplierQuantity:2}
 ],[bill])[0];
 expect(replaced.review).toBe(false);
 expect(replaced.status).toBe('Принято полностью');
 expect(replaced.lines[0]).toMatchObject({received:10,returned:0,returnedGross:2,replaced:2,netReceived:10,toShip:0});
 const again=supplierOrders([request],[scoped],[
  {...delivery,shippedQuantity:10,receivedQuantity:10,returnedToSupplierQuantity:4,replacedToSupplierQuantity:2}
 ],[bill])[0];
 expect(again.review).toBe(false);
 expect(again.status).toBe('Частичный возврат');
 expect(again.lines[0]).toMatchObject({returned:2,returnedGross:4,replaced:2,netReceived:8});
 expect(shipmentLimits([{...delivery,shippedQuantity:1}],again).lines[0].error).toMatch(/не больше 0/);
});

it('links the exact shipment, leaving ambiguous and unrelated bills unmatched', () => {
 const second={...delivery,id:8};
 const bill={...offer,id:21,offerId:4};
 const rows=[delivery,second];
 expect(invoiceDelivery(bill,null,rows)).toBeNull();
 const split={...bill,deliveryIds:[7,8]};
 expect(invoiceDelivery(split,null,[delivery])).toBeNull();
 expect(invoiceDelivery({...bill,deliveryIds:[]},null,[delivery])).toBeNull();
 expect(invoiceShipments(split,[second,delivery])).toEqual(rows);
 expect(invoiceShipments(split,[delivery,{...second,companyId:9}])).toEqual([delivery,null]);
 expect(invoiceDelivery(bill,{supplyDeliveryId:8},rows)).toBe(second);
 expect(invoiceDelivery({...bill,deliveryId:7},null,rows)).toBe(delivery);
 expect(invoiceDelivery({...bill,deliveryId:9},null,rows)).toBeNull();
 for (const key of ['companyId','supplierId','requestId','offerId']) {
  expect(invoiceDelivery({...bill,[key]:99,deliveryId:7},null,rows)).toBeNull();
 }
});
