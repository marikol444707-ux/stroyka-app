import {buildReconciliationDraft,reconciliationContracts,reconcileDraft} from './customerReconciliation';
import {project,doc} from './customerReconciliation.fixture';
const p={id:2,companyId:2,projectId:3,customerActDocumentId:8,amount:300,date:'2026-12-04'};
const reversal={id:4,companyId:2,projectId:3,customerActDocumentId:8,reversedCustomerReceiptId:2,amount:-300,date:'2026-12-07'};
const period=['2026-12-01','2026-12-28'];
test('only signed KS-3 and linked receipts for exact scope; KS-2 is not counted twice',()=>{
  const all=reconciliationContracts(2,project,[doc,{...doc,id:1,docType:'Акт КС-2'},
    {...doc,id:9,companyId:4},{...doc,id:10,projectId:4},{...doc,id:11,signStatus:'Черновик'}],
    [p,{...p,id:3,companyId:4},{...p,id:5,customerActDocumentId:null,amount:500}]);
  expect(all.contracts).toHaveLength(1);
  expect(all.contracts[0].rows.map(r=>r.key)).toEqual(['ks3:8','payment:2']);
  const report=reconcileDraft(all.contracts[0],...period,'-30.00',[]);
  expect(report).toMatchObject({start:-3000,debit:100000,credit:30000,closing:67000});
});
test('linked reversal travels as debit and manual confirmed correction is separate',()=>{
  const group=reconciliationContracts(2,project,[doc],[{...p,customerReceiptReversalId:4},reversal]).contracts[0];
  const manual=[{date:'2026-12-09',description:'Банковская выписка <x>',kind:'credit',amount:'250'}];
  expect(reconcileDraft(group,...period,'0',manual)).toMatchObject({debit:130000,credit:55000,closing:75000});
  const html=buildReconciliationDraft(group,...period,'0',manual);
  expect(html).toContain('Акт сверки взаиморасчётов');
  expect(html).toContain('750,00');
  expect(html).toContain('Уточнение: Банковская выписка &lt;x&gt;');
  expect(html).not.toContain('Заказчик <x>');
});
test('when KS-3 snapshot cannot be verified it is omitted visibly',()=>{
  const all=reconciliationContracts(2,project,[{...doc,partySnapshotHash:''}],[]);
  expect(all).toMatchObject({contracts:[],unverified:1});
});
test('explicit opening and correct period or supplemental evidence are mandatory',()=>{
  const group=reconciliationContracts(2,project,[doc],[]).contracts[0];
  expect(reconcileDraft(group,...period,'',[])).toBeNull();
  expect(reconcileDraft(group,'2026-02-31','2026-12-28','0',[])).toBeNull();
  expect(reconcileDraft(group,...period,'0',[{date:'2026-11-01',description:'abc',kind:'debit',amount:'1'}])).toBeNull();
  expect(reconcileDraft(group,...period,'0',[{date:'2026-12-01',description:'',kind:'debit',amount:'1'}])).toBeNull();
});
test('repeated KS-2 or contradictory payment is rejected instead of inflating debt',()=>{
  expect(()=>reconciliationContracts(2,project,[doc,{...doc,id:9,partySnapshot:{...doc.partySnapshot,
    document:{...doc.partySnapshot.document,id:9}}}],[])).toThrow();
  expect(()=>reconciliationContracts(2,project,[doc],[{...p,projectId:4}])).toThrow();
  expect(()=>reconciliationContracts(2,project,[doc],[p,reversal])).toThrow();
});
test('advance credits are flagged, not counted as another payment',()=>{
  const result=reconciliationContracts(2,project,[doc],[p,{id:5,companyId:2,amount:500,date:'2026-12-01',
    advanceCredits:[{documentId:8,amount:'200'}]}]);
  expect(result.pendingCredits).toBe(true);
  expect(reconcileDraft(result.contracts[0],...period,'0',[]).closing).toBe(70000);
});
