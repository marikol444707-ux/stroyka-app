import * as XLSX from 'xlsx';
import {statementWorkbook,statementPdf} from '../../utils/print/statementExport';
import {signedStatement} from '../../utils/print/signedStatements';
import {createDocumentActions} from './documentActions';
import {buildMasterActDocContent,buildBrigadeActDocContent} from '../../utils/print/contractorActDocumentBuilders';

const project = {id:8, companyId:2, name:'Корпус А',client:'Заказчик',contractNumber:'Д-22'};
const dates = {periodStart:'2026-12-01',periodEnd:'2026-12-12'};
const signed = {companyId:2,project:project.name,status:'Подписан',...dates};
const options={from:dates.periodStart,to:dates.periodEnd,number:'15',date:'2026-12-13'};
const acts=[
  {...signed,id:3,totalAmount:'256.68',workJournalIds:'[15]'},
  {...signed,id:4,totalAmount:143.95,status:'Оплачен',workJournalIds:[16]},
  {...signed,id:5,totalAmount:700,status:'Новый'},
  {...signed,id:6,totalAmount:9999,companyId:7},
  {...signed,id:7,totalAmount:100,periodEnd:'2026-12-22'},
];
const workJournal=[
  {...signed,id:15,status:'Подтверждено',description:'Укладка',quantity:1,unit:'мтрубопровода',executionPricePerUnit:256.68,executionTotal:256.68},
  {...signed,id:16,status:'Подтверждено',description:'Доп. работа',quantity:0.5,unit:'1задвижка',executionPricePerUnit:287.9,executionTotal:143.95,unexpectedWorkId:1},
];
function generate(interimActs, settings=options) {
  const showPreview=jest.fn();
  const actions=createDocumentActions({interimActs,showPreview,workJournal,projects:[project],
    ks2ItemsFromEstimate:()=>[{total:122911.93}],estimateChangeRowsForDocs:()=>[{total:4000}],
    companyRequisites:{fullName:'Тестовый подрядчик',directorName:'Подписант'}});
  actions.showKS2(project,settings);
  return [showPreview.mock.calls[0][0],actions.buildKS3Content(project,settings)];
}

test('KS forms use only signed period acts, never unpaid extras, estimates or a namesake',()=>{
  const [a,b]=generate(acts);
  for (const html of [a,b]) {
    expect(html).toContain('400,63');
    expect(html).toContain('256,68');
    expect(html).toContain('143,95');
    expect(html).toContain('Д-22');
    expect(html).toContain('13.12.2026');
    expect(html).toContain('№ 15');
    expect(html).not.toMatch(/4 000|122 911|9 999|НДС 20%/);
    expect(html).toContain('вне сметы');
  }
  expect(a).toContain('0,5');
  expect(a).toContain('м трубопровода');
  expect(a).toContain('1 задвижка');
  expect(a.indexOf('Доп. работа')).toBeGreaterThan(a.indexOf('вне сметы'));
});

test('no signed act means no substitute amount, even if the journal contains work',()=>{
  for(const html of generate([])) {
    expect(html).toContain('Нет подписанных актов');
    expect(html).not.toMatch(/4 000|122 911|к оплате/);
  }
});

test('one signed amount without detail is preserved and not guessed from the journal',()=>{
  for(const html of generate([{...signed,id:15,totalAmount:25,workJournalIds:'[99]'}])) {
    expect(html).toContain('25,00');
    expect(html).not.toContain('Укладка');
  }
});

test('both performer templates preserve cents, fractional quantities and date formatting',()=>{
  const html=buildBrigadeActDocContent({id:6,projectName:project.name},{
    allBrigadeItems:[{contractId:6,name:'Укладка',unit:'1м3железобетона',doneQuantity:0.5,priceBrigade:513.36}]});
  expect(html).toContain('256,68');
  expect(html).toContain('1 м3 железобетона');
  const master=buildMasterActDocContent(acts[1],{workJournal});
  expect(master).toContain('12.12.2026');
  expect(master).toContain('143,95');
  expect(master).toContain('0,5');
});

test('a name without an id must be unique even within the current company',()=>{
  expect(signedStatement('КС-3',project,{projects:[project,{...project,id:9}],interimActs:acts},options))
    .toContain('Нет подписанных актов');
});

test('both exports retain numeric totals and the workbook treats names as plain text',()=>{
  const htmls=generate(acts);
  for(const html of htmls) {
    const safe=html.replace('Укладка','=2+2');
    const pdf=statementPdf(safe);
    expect(JSON.stringify(pdf.content)).toContain('400,63 ₽');
    const bytes=XLSX.write(statementWorkbook(XLSX,safe),{type:'array',bookType:'xlsx'});
    const sheet=XLSX.read(bytes,{type:'array',cellNF:true}).Sheets['Документ'];
    expect(Object.values(sheet)).toContainEqual(expect.objectContaining({t:'n',v:400.63,z:'#,##0.00'}));
    if(safe.includes('=2+2')) {
      const name=Object.values(sheet).find(cell=>cell.v==='=2+2');
      expect(name.t).toBe('s');
      expect(name.f).toBeUndefined();
    }
  }
});
