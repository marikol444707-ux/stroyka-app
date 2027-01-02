import * as XLSX from 'xlsx';
import { createDocumentActions } from './documentActions';
import { customerActRows } from '../customer-cabinet/actAmounts';
import { buildCustomerActPreview, customerStatementPeriod } from '../customer-cabinet/actPreview';
import { statementPdf, statementWorkbook } from '../../utils/print/statementExport';
import { PREVIEW_INVALIDATED } from '../../hooks/usePreviewInvalidation';

const project={id:10,companyId:2,name:'Объект А',client:'Заказчик'};
const owner={projectId:10,companyId:2};
const ctx={mode:'company',selectedCompanyId:2,selectedCompany:{id:2,role:'директор'}};
const estimates=[{...owner,id:8,revision:3,status:'Активная',smetaType:'Заказчик',sectionsLoaded:true,
  sections:[{name:'Отделка',items:[{id:'work-1',name:'Отделка стены',unit:'м2',quantity:10,priceWork:137.35,priceMaster:40}]}]}];
const journal=[1,2,3].map(id=>({...owner,id,estimateId:8,estimateItemKey:'work-1',quantity:2,unit:'м2',
  executionTotal:80,executionPricePerUnit:40,customerTotal:0,status:'Подтверждено'}));
const acts=journal.map(({id})=>({id:3+id,companyId:2,project:project.name,totalAmount:80,status:'Оплачен',
  periodStart:'2026-12-0'+id,periodEnd:'2026-12-0'+id,workJournalIds:[id]}));
const source={
  '/interim-acts?statement_project_id=10':[...acts,{...acts[0],id:1,sourceType:'daily_work'},{...acts[0],id:2,status:'Аннулирован'},
    {...acts[0],id:3,companyId:9}],
  '/work-journal?project_id=10':journal, '/unexpected-works':[], '/estimates?summary=true':estimates, '/estimates?summary=false&ids=8':estimates,
  '/project-documents':[],
};
const before=global.fetch;
afterEach(()=>{global.fetch=before;});
function setup(overrides={},companyContext=ctx) {
  const showPreview=jest.fn();
  global.fetch=jest.fn(async (url,opts)=>{
    const path=new URL(url,'http://localhost').pathname+new URL(url,'http://localhost').search;
    const rows={...source,...overrides}[path];
    return {ok:Array.isArray(rows),json:async()=>rows};
  });
  const actions=createDocumentActions({user:{id:1,role:'директор'},companyContext,projects:[project],showPreview,
    companyRequisites:{fullName:'ООО Подрядчик',directorName:'Автоподпись'},
    interimActs:acts,workJournal:journal.slice(0,1)});
  const open=async (kind='КС-2',options={},basis)=>{
    await actions.showStatement(kind,project,options,basis);
    return showPreview.mock.calls.at(-1)?.[0];
  };
  return {open,showPreview};
}

test.each(['КС-2','КС-3'])('%s uses exact client rows for both exports, independently of internal settlements',async kind=>{
  const {open}=setup();
  const html=await open(kind,{number:'42',sender:'Вручную',contract:'А-1'});
  expect(html).toContain('824,10 ₽');
  expect(html).toContain('Вручную');
  expect(html).not.toMatch(/240,00|40,00|80,00|Автоподпись|ВСЕГО к оплате/);
  expect(buildCustomerActPreview(project,customerActRows(project,estimates,journal),kind==='КС-2'?'ks2':'ks3')).toContain('824,10');
  expect(buildCustomerActPreview(project,customerActRows(project,estimates,journal),kind==='КС-2'?'ks2':'ks3')).toContain('работам из подписанных актов');
  const bytes=XLSX.write(statementWorkbook(XLSX,html),{type:'array',bookType:'xlsx'});
  const cells=Object.values(XLSX.read(bytes,{type:'array'}).Sheets['Документ']);
  expect(cells).toContainEqual(expect.objectContaining({t:'n',v:824.1}));
  expect(JSON.stringify(statementPdf(html))).toContain('824,10 ₽');
  for (const [,options] of global.fetch.mock.calls) expect(options.headers['X-Company-Id']).toBe('2');
  expect(await open(kind,{from:'2026-12-02',to:'2026-12-03'})).toContain('549,40 ₽');
  const internal=await open(kind,{},'performer');
  expect(internal).toContain('240,00 ₽');
  expect(internal).toContain('Внутренний');
  expect(internal).not.toContain('824,10');
});

test.each([
  {'/work-journal?project_id=10':[{...journal[0],companyId:9},...journal.slice(1)]},
  {'/work-journal?project_id=10':[{...journal[0],status:'На проверке'},...journal.slice(1)]},
  {'/work-journal?project_id=10':[{...journal[0],estimateItemKey:'unknown'},...journal.slice(1)]},
  {'/interim-acts?statement_project_id=10':[...acts,{...acts[0],id:99}]},
  {'/interim-acts?statement_project_id=10':[{...acts[0],workJournalIds:'[1,1]'}]},
  {'/estimates?summary=false&ids=8':null},
  {'/estimates?summary=false&ids=8':[{...estimates[0],revision:4}]},
  {'/estimates?summary=false&ids=8':[{...estimates[0],projectId:88}]},
  {'/estimates?summary=false&ids=8':[{...estimates[0],smetaType:'Исполнитель'}]},
  {'/estimates?summary=true':[]},
])('missing or conflicting source %# blocks export and never falls back to internal cost',async override=>{
  const {open}=setup(override);
  const html=await open();
  expect(html).toMatch(/role="alert"/);
  expect(html).not.toMatch(/signed-statement|240,00|824,10|80,00/);
});
test('customer statement warns but keeps linked rows when one journal row is unlinked', async () => {
  const mixedJournal = journal.map((row, index) => index === 0 ? { ...row, estimateItemKey: '' } : row);
  const {open}=setup({'/work-journal?project_id=10': mixedJournal});
  const html=await open();
  expect(html).toContain('role="alert"');
  expect(html).toContain('Не включены работы без связи со сметой');
  expect(html).toContain('549,40 ₽');
});

test('signed brigade and interim acts can share a number but never the same work', async ()=>{
  const key='/interim-acts?statement_project_id=10';
  const brigade={...acts[1],id:acts[0].id,sourceType:'brigade_contract',projectId:10};
  const {open}=setup({[key]:[acts[0],brigade]});
  for (const kind of ['КС-2','КС-3']) {
    const customer=await open(kind);
    expect(customer).toContain('549,40 ₽');
    expect(customer).not.toMatch(/160,00|80,00|40,00|Акт бригады №/);
    const internal=await open(kind,{},'performer');
    expect(internal).toContain('160,00 ₽');
    expect(internal).toContain('Акт бригады № 4');
    expect(internal).toContain('Стоимость работ по актам до удержаний');
    expect(internal).not.toContain('ВСЕГО к оплате');
    expect(internal).not.toContain('549,40');
  }
  for(const basis of ['customer','performer']){
    const overlap=setup({[key]:[acts[0],{...brigade,workJournalIds:[1]}]});
    expect(await overlap.open('КС-2',{},basis)).toContain('role="alert"');
  }
});

test('customer extra included only once performed and approved, no zero-price fallback',async ()=>{
  const extra={...owner,id:11,quantity:2,total:4000,price:2000,description:'Стяжка',unit:'м2',status:'Утверждено отдельной допработой'};
  const alt={'/unexpected-works':[extra]};
  expect(await setup(alt).open()).toContain('824,10 ₽');
  alt['/work-journal?project_id=10']=[...journal.slice(0,2),{...journal[2],unexpectedWorkId:11,quantity:1}];
  expect(await setup(alt).open()).toContain('2 549,40 ₽');
  for(const change of [{status:'Ожидает согласования'},{price:0,total:0},{includedInEstimateId:8}]){
    alt['/unexpected-works']=[{...extra,...change}];
    expect(await setup(alt).open()).not.toContain('signed-statement');
  }
});
test('cannot reuse data across roles or company switches',async ()=>{
  for (const selection of [{...ctx,selectedCompanyId:7},{...ctx,selectedCompany:{role:'главный_инженер'}},{...ctx,mode:'all_companies'}]){
    const {open}=setup({},selection);
    expect(await open()).not.toContain('signed-statement');
    expect(global.fetch).not.toHaveBeenCalled();
  }
  const {open,showPreview}=setup();
  const pending=open();
  window.dispatchEvent(new Event(PREVIEW_INVALIDATED));
  await pending;
  expect(showPreview.mock.calls.flat().join(' ')).not.toContain('signed-statement');
});

test('fractional cumulative price across three periods never loses a cent',async ()=>{
  const changed=[{...estimates[0],sections:[{name:'Работы',items:[
    {name:'Работа',id:'work-1',unit:'м2',quantity:6,isImported:true,type:'work',lineTotal:100}]}]}];
  const {open}=setup({'/estimates?summary=false&ids=8':changed});
  for (const [index,amount] of ['33,33','33,34','33,33'].entries()) {
    const from=acts[index].periodStart;
    expect(await open('КС-2',{from,to:from})).toContain(amount+' ₽');
  }
  expect(await open()).toContain('100,00 ₽');
});

test('accountant gets only the scoped statement projection and never substitutes a full estimate',async ()=>{
  const accountant={...ctx,selectedCompany:{id:2,role:'бухгалтер'}};
  const scoped='/estimates?summary=false&ids=8&statement_project_id=10';
  const {open}=setup({[scoped]:estimates,'/estimates?summary=false&ids=8':null},accountant);
  expect(await open()).toContain('824,10 ₽');
  expect(global.fetch.mock.calls.some(([url])=>url.endsWith(scoped))).toBe(true);
  expect(global.fetch.mock.calls.some(([url])=>url.endsWith('/estimates?summary=false&ids=8'))).toBe(false);
  const missing=setup({[scoped]:[{...estimates[0],sections:[]}]},accountant);
  expect(await missing.open()).toContain('role="alert"');
  expect(await missing.open('КС-2',{},'performer')).toContain('240,00 ₽');
});


test('statement resolves exact contract item identity and equivalent units', async () => {
  const contractEstimates = [{...estimates[0],
    sections: [{...estimates[0].sections[0],
      items: [{...estimates[0].sections[0].items[0], contractItemId: 'contract-1'}],
    }],
  }];
  const scopedJournal = [{...journal[0], estimateItemKey: '', contractItemId: 'contract-1', unit: 'м²'}];
  const scopedAct = [{...acts[0], workJournalIds: [scopedJournal[0].id]}];
  const {open} = setup({
    '/work-journal?project_id=10': scopedJournal,
    '/interim-acts?statement_project_id=10': scopedAct,
    '/estimates?summary=true': contractEstimates,
    '/estimates?summary=false&ids=8': contractEstimates,
  });
  const html = await open('КС-2', {number: '42', sender: 'Вручную', contract: 'А-1'});
  expect(html).toContain('274,70 ₽');
  expect(html).not.toContain('Проверьте привязку работ');
});

test('statement accepts approved extra work aliases from the API payload', async () => {
  const extraJournal = [{...journal[0], unexpectedWorkId: 11, estimateItemKey: ''}];
  const extraOffer = {...owner, id: 11, quantity: undefined, delta_quantity: 2,
    price: undefined, price_per_unit: 2000, total: undefined, total_price: 4000,
    description: 'Стяжка', unit: 'м2', status: 'Утверждено отдельной допработой'};
  const {open} = setup({
    '/work-journal?project_id=10': extraJournal,
    '/interim-acts?statement_project_id=10': [{...acts[0], workJournalIds: [extraJournal[0].id]}],
    '/unexpected-works': [extraOffer],
  });
  const html = await open('КС-2', {number: '42', sender: 'Вручную', contract: 'А-1'});
  expect(html).toContain('4 000,00 ₽');
  expect(html).not.toContain('Проверьте привязку работ');
});

test('customer act does not confuse estimate row IDs with contract item IDs', () => {
  const localEstimates = [{...owner, id: 8, revision: 1, status: 'Активная', smetaType: 'Заказчик', sectionsLoaded: true,
    sections: [{name: 'Работы', items: [
      {id: 'work-A', name: 'Работа A', unit: 'м2', quantity: 1, priceWork: 100},
      {id: '17', name: 'Работа B', unit: 'м2', quantity: 1, priceWork: 200},
    ]}] }];
  const entry = {...owner, id: 99, estimateId: 8, estimateItemKey: 'unknown',
    contractItemId: 17, quantity: 1, unit: 'м2', status: 'Подтверждено'};
  expect(() => customerActRows(project, localEstimates, [entry])).toThrow();
});

test('customer act refuses a mixed-scale unit instead of changing its dimension', () => {
  const localEstimates = [{...owner, id: 8, revision: 1, status: 'Активная', smetaType: 'Заказчик', sectionsLoaded: true,
    sections: [{name: 'Работы', items: [
      {id: 'work-1', name: 'Площадь', unit: 'м2', quantity: 10, priceWork: 100},
    ]}] }];
  const entry = {...owner, id: 100, estimateId: 8, estimateItemKey: 'work-1',
    quantity: 1, unit: '100 м2', status: 'Подтверждено'};
  expect(() => customerActRows(project, localEstimates, [entry])).toThrow();
});


test.each(['ks2', 'ks3'])('customer %s preview includes the reporting period', kind => {
  const datedJournal = [
    {...journal[0], date: '2026-12-01'},
    {...journal[1], confirmedAt: '2026-12-31T12:00:00Z'},
  ];
  const rows = customerActRows(project, estimates, datedJournal);
  rows.period = customerStatementPeriod(datedJournal, 'Europe/Moscow');
  const html = buildCustomerActPreview(project, rows, kind);
  expect(html).toContain('Отчётный период: 01.12.2026 — 31.12.2026');
});


test('customer statement period ignores journal rows without a source date', () => {
  expect(customerStatementPeriod([{date: '2026-12-01'}, {}], 'Europe/Moscow'))
    .toEqual({from: '2026-12-01', to: '2026-12-01'});
  expect(customerStatementPeriod([{}], 'Europe/Moscow')).toBeNull();
});


test('customer statement period keeps a single signed journal day', () => {
  expect(customerStatementPeriod([{date: '2026-12-31'}], 'Europe/Moscow'))
    .toEqual({from: '2026-12-31', to: '2026-12-31'});
});
