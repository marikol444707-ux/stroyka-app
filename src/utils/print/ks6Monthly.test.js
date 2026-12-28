import { createDocumentActions } from '../../features/documents/documentActions';
import { buildKS6MonthlyBreakdown } from './ks6Monthly';
import { buildWorkJournalDocContent, buildKS11DocContent, buildKS14DocContent } from '../printDocumentBuilders';

const project={id:7,companyId:2,name:'Школа <9>',client:'Заказчик'};
const profile={companyId:2,fullName:'ООО Учебное',okpo:'12345678'};
const source={companyId:2,projectId:7,status:'Подтверждено',date:'2026-01-03',estimateId:3,estimateItemKey:'row1',
  estimateItemName:'Проводка <b>',description:'Проводка',unit:'м',quantity:2,customerPricePerUnit:100,customerTotal:200,total:50};
const parse = html => new DOMParser().parseFromString(html,'text/html');
const texts= row => Array.from(row.cells,cell=>cell.textContent);
test('monthly quantities and exact customer cents accumulate only confirmed scoped rows, never execution amounts',()=>{
  const rows=[source,{...source,date:'2026-02-04',quantity:3,customerTotal:300.01},
    {...source,status:'На проверке',date:'2026-02-09',quantity:80,customerTotal:8000},
    {...source,companyId:9,date:'2026-02-08',quantity:99,customerTotal:9900}];
  const html=buildWorkJournalDocContent(rows,project,'2026-01-01','2026-02-28',{companyRequisites:profile,customerAmountCompanyId:2});
  const doc=parse(html);
  const monthly=doc.querySelectorAll('table')[1];
  expect(monthly.textContent).toContain('2026-01');
  expect(monthly.textContent).toContain('2026-02');
  expect(texts(monthly.tBodies[0].rows[0])).toEqual(['Проводка <b>','м','2','200,00','3','300,01','5','500,01']);
  expect(monthly.querySelector('b')).toBeNull();
  expect(html).toContain('Накопительный итог относится к этой выгрузке');
});
test('foreign or missing customer amount grant hides customer sums even if data is present',()=>{
  for(const companyId of [undefined,3]){
    const html=buildWorkJournalDocContent([source],project,'','',{companyRequisites:profile,customerAmountCompanyId:companyId});
    expect(html).not.toContain('Сумма заказчика, ₽');
    expect(html).not.toContain('200,00');
  }
  expect(buildWorkJournalDocContent([source],project,'','',{companyRequisites:{...profile,companyId:3}})).not.toContain('Проводка');
});
test('missing amounts, standalone positions, malformed dates and invalid quantities stay explicit',()=>{
  const rows=[{...source,customerTotal:null,total:99},
    {...source,estimateItemKey:'',quantity:4,customerTotal:400},
    {...source,estimateItemKey:'',quantity:5,customerTotal:500},
    {...source,date:'2026-02-31',estimateItemName:'INVALID'},
    {...source,date:'2026-03-01',estimateItemName:'OUTSIDE'}];
  const doc=parse(buildKS6MonthlyBreakdown(rows,'2026-01-01','2026-02-28',true));
  const monthly=doc.querySelector('table');
  expect(monthly.tBodies[0].rows).toHaveLength(3);
  expect(texts(monthly.tBodies[0].rows[0])).toEqual(['Проводка <b>','м','2','не подтверждено','2','не подтверждено']);
  expect(monthly.textContent).not.toContain('INVALID');
  expect(monthly.textContent).not.toContain('OUTSIDE');
  expect(doc.body.textContent).toContain('Записи без проверенной даты');
});
test('more than four months split without losing previous cumulative rows',()=>{
  const rows=Array.from({length:5},(_,i)=>({...source,date:'2026-0'+(i+1)+'-03'}));
  const doc=parse(buildKS6MonthlyBreakdown(rows,'','',true));
  const tables=doc.querySelectorAll('table');
  expect(tables).toHaveLength(2);
  expect(texts(tables[1].tBodies[0].rows[0]).slice(-2)).toEqual(['10','1 000,00']);
});
test.each([buildKS11DocContent,buildKS14DocContent])('acceptance forms require real decisions and signature details',build=>{
  const html=build(project,{companyRequisites:profile,hiddenActs:[
    {companyId:2,projectId:7,status:'Подписан'},
    {companyId:2,projectId:7,status:'Черновик'},
    {companyId:3,projectId:8,status:'Подписан'},
    {projectName:'Школа <9>',status:'Подписан'},
  ]});
  expect(html).toContain('Черновик по форме');
  expect(html).toContain('12345678');
  expect(html).toContain('ООО Учебное');
  expect(html).toContain('Дата подписания: ____________');
  expect(html).not.toContain('Объект пригоден к эксплуатации');
  expect(html).not.toContain('Объект <b>принят');
  expect(html).not.toContain('ГОСУДАРСТВЕННОЙ ПРИЁМОЧНОЙ КОМИССИЕЙ');
  expect(html).toContain('Школа &lt;9&gt;');
  expect(build(project,{companyRequisites:{...profile,companyId:8}})).not.toContain('ООО Учебное');
});
test('KS-11 counts exact owned acts, KS-14 has the correct title',()=>{
  const html=buildKS11DocContent(project,{companyRequisites:profile,hiddenActs:[
    {companyId:2,projectId:7,status:'Подписан'},
    {companyId:2,projectId:7,status:'Черновик'},
    {companyId:8,projectId:7,status:'Подписан'},
    {companyId:2,projectId:7,status:'Аннулирован'},
  ]});
  expect(html).toContain('1 / 2');
  expect(html).toContain('0322003');
  expect(buildKS14DocContent(project,{companyRequisites:profile})).toContain('0322004');
  expect(buildKS14DocContent(project,{companyRequisites:profile})).toContain('АКТ ПРИЁМКИ ЗАКОНЧЕННОГО СТРОИТЕЛЬСТВОМ ОБЪЕКТА ПРИЁМОЧНОЙ КОМИССИЕЙ');
});

test.each([
  ['директор','company',2,true],
  ['бухгалтер','company',2,true],
  ['прораб','company',2,false],
  ['директор','all_companies',2,false],
  ['директор','company',3,false],
])('print action scopes customer columns to authorized selected membership (%s / %s / %s)',(role,mode,companyId,visible)=>{
  const actions=createDocumentActions({user:{id:5,role:'директор'},projects:[project],companyRequisites:profile,
    companyContext:{mode,selectedCompanyId:companyId,selectedCompany:{companyId,role}}});
  const html=actions.buildWorkJournalContent([source],project,'','');
  expect(html.includes('Сумма заказчика, ₽')).toBe(visible);
  expect(html.includes('200,00')).toBe(visible);
});
