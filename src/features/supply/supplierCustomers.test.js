import { supplierCustomers, supplierBalance } from './supplierCustomerProjection';
const requests=[{id:1,companyId:2,companyName:'Одинаково'},{id:2,companyId:3,companyName:'Одинаково'}];
const offers=[{id:11,requestId:1,companyId:2,supplierId:7,status:'Утверждено'},{id:12,requestId:2,companyId:3,supplierId:7,status:'Получено'}];
it('separates same-name customers and does not mix invoice identities',()=>{
 const invoices=[{id:21,offerId:11,requestId:1,companyId:2,supplierId:7},{id:22,offerId:12,requestId:2,companyId:3,supplierId:7},{id:23,offerId:11,requestId:1,companyId:3,supplierId:7},{id:24,offerId:11,requestId:2,companyId:2,supplierId:7}];
 const rows=supplierCustomers(requests,offers,[],invoices);
 expect(rows.map(r=>r.id)).toEqual(['2','3']);
 expect(rows[0].requests.map(r=>r.id)).toEqual([1]);
 expect(rows[0].orders.map(r=>r.id)).toEqual([11]);
 expect(rows[0].invoices.map(r=>r.id)).toEqual([21]);
 expect(rows[1].invoices.map(r=>r.id)).toEqual([22]);
});
it('removes customers without live request/offer pairing and ignores foreign supplier links',()=>{
 expect(supplierCustomers([],offers,[],[])).toEqual([]);
 expect(supplierCustomers(requests,[],[],[])).toEqual([]);
 const rows=supplierCustomers(requests,offers,[{id:1,offerId:11,requestId:1,companyId:2,supplierId:99}],[]);
 expect(rows[0].deliveries).toEqual([]);
});

test('balances count each issued invoice once in kopecks and respect missing permissions', () => {
 const bill = {id:1,status:'Частично оплачен',amount:'10.21',paidAmount:'5.12'};
 const rows = [bill,bill,{id:2,status:"Оплачен",amount:1,paidAmount:1},{id:3,amount:5,paidAmount:0,status:'Отменён'}];
 expect(supplierBalance(rows)).toEqual({amount:11.21,paid:6.12,due:5.09,pending:0,credit:0,overpaid:0});
 expect(supplierBalance([...rows,{id:4}])).toBeNull();
 expect(supplierBalance([{id:1,amount:1,paidAmount:2}])).toBeNull();
});

test('pending invoices, partial payments and credits stay separate for the same customer', () => {
 const bill = {companyId:1,id:1,status:'На утверждении',amount:4000,paidAmount:0};
 expect(supplierBalance([bill])).toMatchObject({pending:4000,due:0});
 const approved = {...bill,status:'Утверждён'};
 expect(supplierBalance([approved])).toMatchObject({pending:0,due:4000});
 const partial = {...approved,status:'Частично оплачен',paidAmount:'1500.25'};
 expect(supplierBalance([partial])).toMatchObject({paid:1500.25,due:2499.75});
 const credit = {...approved,id:2,amount:200,creditAmount:50,effectiveAmount:150,paidAmount:200,status:'Оплачен'};
 expect(supplierBalance([partial,credit])).toMatchObject({due:2499.75,overpaid:50,credit:50});
 expect(supplierBalance([{...approved,paidAmount:4000,status:'Оплачен'}])).toMatchObject({due:0,paid:4000});
 expect(supplierBalance([{...credit,effectiveAmount:180}])).toBeNull();
 expect(supplierBalance([{...bill,paidAmount:undefined}])).toBeNull();
 expect(supplierBalance([{...bill,status:'Черновик'}])).toBeNull();
});
