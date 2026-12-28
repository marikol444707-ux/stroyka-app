import {buildSupplierReconciliationDraft,readSupplierPaymentHistory,supplierReconciliationDraft,
  supplierReconciliationParties,supplierBalanceText} from './supplierReconciliation';

const companyId=2,supplierId=10;
const profile={companyId,fullName:'ООО Учебный покупатель',inn:'1234567890',kpp:'123456789'};
const supplier={companyId,id:supplierId,name:'ООО <Поставщик>',inn:'9876543210',relatedSupplierIds:[10,11]};
const parties=supplierReconciliationParties(companyId,profile,[supplier]);
function op(operationId,overrides={}) {
  return {operationId,companyId,payerCompanyId:companyId,supplierId,documentKind:'invoice',documentId:operationId+200,
    kind:'payment',amount:'100.12',signedAmount:'100.12',nonCash:false,paidAt:'2026-12-10',projectPaymentId:operationId+100,...overrides};
}
const page=(items,hasMore=false,nextCursor=null)=>({schemaVersion:1,companyId,items,hasMore,nextCursor});

test('catalog requires exact ownership and separate supplier IDs; missing global/foreign rows fail closed',()=>{
  expect(parties.suppliers[0]).toMatchObject({id:10,companyId:2,related:1,name:'ООО <Поставщик>'});
  for(const rows of [[{...supplier,companyId:3}],[{...supplier,companyId:null}],[supplier,{...supplier}]]){
    expect(()=>supplierReconciliationParties(companyId,profile,rows)).toThrow();
  }
  expect(()=>supplierReconciliationParties(3,profile,[supplier])).toThrow();
});

test('loads complete descending pages scoped by supplier and payer; reversal/refund are separate dated movements, credit is informational',async()=>{
  const read=jest.fn().mockResolvedValueOnce(page([
    op(9,{kind:'reversal',signedAmount:'-100.12',paidAt:'2026-12-12'}),
    op(8,{kind:'refund',signedAmount:'-100.12',paidAt:'2026-12-11'}),
  ],true,8)).mockResolvedValueOnce(page([
    op(7),
    op(6,{kind:'credit',signedAmount:'0.00',nonCash:true,projectPaymentId:null}),
  ]));
  const history=await readSupplierPaymentHistory(read,companyId,supplierId,{limit:2});
  expect(read.mock.calls.map(c=>c[0])).toEqual([
    '/companies/2/supplier-payments?limit=2&payerCompanyId=2&supplierId=10',
    '/companies/2/supplier-payments?limit=2&payerCompanyId=2&supplierId=10&beforeId=8',
  ]);
  expect(history.rows.map(r=>[r.debit,r.credit])).toEqual([[0,10012],[0,10012],[10012,0]]);
  expect(history.nonCash).toHaveLength(1);
});

test.each([
  {companyId:3},{payerCompanyId:3},{supplierId:11},{paidAt:'2026-02-31'},{signedAmount:'-100.12'},
  {signedAmount:'9.00'},{nonCash:true},{projectPaymentId:null},{kind:'credit'},
])('rejects invalid or foreign operation %o',async overrides=>{
  await expect(readSupplierPaymentHistory(async()=>page([op(1,overrides)]),companyId,supplierId)).rejects.toThrow();
});
test('refuses incomplete history, repeated cursor, duplicate money projection, or extra scope',async()=>{
  const repeat=jest.fn().mockResolvedValueOnce(page([op(4)],true,4)).mockResolvedValueOnce(page([op(4)],true,4));
  await expect(readSupplierPaymentHistory(repeat,2,10,{limit:1})).rejects.toThrow();
  await expect(readSupplierPaymentHistory(async()=>page([op(4)],true,4),2,10,{limit:1,maxPages:1})).rejects.toThrow();
  await expect(readSupplierPaymentHistory(async()=>page([op(4),op(3,{projectPaymentId:104})]),2,10)).rejects.toThrow();
  await expect(readSupplierPaymentHistory(async()=>({...page([]),companyId:3}),2,10)).rejects.toThrow();
  await expect(readSupplierPaymentHistory(async()=>page([op(4)],false,4),2,10)).rejects.toThrow();
});
const base={company:parties.company,supplier:parties.suppliers[0],from:'2026-12-01',to:'2026-12-31',
  opening:'200',manual:[{date:'2026-12-10',description:'Накладная <42>',kind:'credit',amount:'300.25'}]};
async function draft(overrides={}) {
  const history=await readSupplierPaymentHistory(async()=>page([
    op(5,{kind:'refund',signedAmount:'-100.12',paidAt:'2026-12-12'}),
    op(4),
    op(3,{paidAt:'2026-11-30'}),
  ]),2,10);
  return {...base,history,...overrides};
}
test('uses actual cash dates, explicit initial balance and manual accrual; no double counting outside period',async()=>{
  const input=await draft(),result=supplierReconciliationDraft(input);
  expect(result).toMatchObject({start:20000,debit:10012,credit:40037,closing:50025});
  expect(result.rows).toHaveLength(3);
  const html=buildSupplierReconciliationDraft(input);
  expect(html).toContain('ООО &lt;Поставщик&gt;');
  expect(html).toContain('Накладная &lt;42&gt;');
  expect(html).toContain('500,25');
  expect(html).not.toContain('2026-11-30');
  expect(html).toContain('Черновик · не подписан');
  expect(supplierBalanceText(-10)).toContain('долг поставщика покупателю');
});
test('blank opening, invalid date, foreign card or duplicate manual operations block preview',async()=>{
  for(const partial of [{opening:''},{opening:'0.001'},{from:'2026-02-31'},{supplier:{...parties.suppliers[0],id:99}},
    {manual:[base.manual[0],base.manual[0]]},{manual:[{...base.manual[0],date:'2026-11-30'}]},
    {supplier:{...parties.suppliers[0],inn:''}}]){
    const input=await draft(partial);
    expect(supplierReconciliationDraft(input)).toBeNull();
    expect(()=>buildSupplierReconciliationDraft(input)).toThrow();
  }
});
