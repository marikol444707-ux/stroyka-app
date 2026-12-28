import * as XLSX from 'xlsx';
import { buildLocalEstimateDraft, localEstimateSource } from './localEstimateDraft';
import { statementWorkbook, statementPdf } from '../../utils/print/statementExport';

const companyContext = {mode:'company', selectedCompanyId:2, selectedCompany:{companyId:2, name:'Компания',role:'директор'}};
const projects = [{id:11,companyId:2,name:'Лицей'}];
const estimate = {id:24,projectId:11,companyId:2,name:'Смета <script>alert(1)</script>',smetaType:'Заказчик',
  sectionsLoaded:true, version:'2.0',revision:7,status:'Активная',workPackage:'Отделка',sections:[
    {name:'Раздел А',items:[
      {sourceCode:'ГЭСН-01',name:'Работа',unit:'м2',quantity:2,priceWork:10.25,priceMaterial:3.1,executionPricePerUnit:99991},
      {obosn:'ФЕР-02',name:'Импорт',unit:'м',quantity:4,isImported:true,itemType:'work',lineTotal:100.01,totalWork:80,totalMaterial:20,priceWork:6},
      {name:'Поправка итога',isImported:true,itemType:'adjustment',lineTotal:-0.01},
      {name:'Без стоимости',quantity:1,unit:'шт'},
    ]},
  ]};
const build = (overrides = {}) => buildLocalEstimateDraft({estimate,projects,companyContext,...overrides});
const parse = html => new DOMParser().parseFromString(html,'text/html');
const withRole = role => ({...companyContext,selectedCompany:{...companyContext.selectedCompany,role}});

test('draft preserves imported line amounts, manual calculation, negative corrections, missing rows, scope and revision',()=>{
  const html = build();
  const doc = parse(html);
  expect(doc.querySelector('script')).toBeNull();
  expect(doc.body.textContent).toContain('Смета <script>alert(1)</script>');
  expect(doc.body.textContent).toContain('Метод расчёта не подтверждён');
  expect(doc.body.textContent).toContain('ревизия 7');
  expect(doc.body.textContent).toContain('ГЭСН-01');
  expect(doc.body.textContent).toContain('ФЕР-02');
  expect(doc.body.textContent).toContain('26,70 ₽');
  expect(doc.body.textContent).toContain('100,01 ₽');
  expect(doc.body.textContent).toContain('-0,01 ₽');
  expect(doc.body.textContent).toContain('126,70 ₽');
  expect(doc.body.textContent).toContain('Не рассчитано строк: 1');
  expect(doc.body.textContent).not.toContain('99991');
  expect(doc.body.textContent).not.toContain('99 991');
  expect(doc.querySelector('section').getAttribute('data-company-id')).toBe('2');
});

test.each(['прораб','бухгалтер','заказчик','мастер','снабженец','кладовщик','',undefined])('rejects role %s even with visible estimate data',role=>{
  expect(build({companyContext:withRole(role)})).toBeNull();
});

test.each(['директор','зам_директора','сметчик','главный_инженер'])('permits a fully loaded customer estimate for %s',role=>{
  expect(build({companyContext:withRole(role)})).not.toBeNull();
});

test('rejects all-company, stale selected company, unconfirmed ownership, summary and archived/ambiguous projects',()=>{
  for (const ctx of [
    {...companyContext,mode:'all_companies'},
    {...companyContext,selectedCompanyId:3},
    {...companyContext,selectedCompany:{...companyContext.selectedCompany,companyId:3}},
    {...companyContext,selectedCompany:{companyId:2}},
    {...companyContext,loading:true},
  ]) expect(build({companyContext:ctx})).toBeNull();
  for (const item of [
    {...estimate,companyId:3},
    {...estimate,companyId:null},
    {...estimate,projectId:null,projectName:'Лицей'},
    {...estimate,sectionsLoaded:false},
    {...estimate,sections:[]},
  ]) expect(build({estimate:item})).toBeNull();
  for (const list of [[{...projects[0],companyId:3}],[{...projects[0],archived:true}],[...projects,...projects]]) {
    expect(build({projects:list})).toBeNull();
  }
  expect(localEstimateSource(estimate,[...projects,{...projects[0],name:'Другой',companyId:3}],companyContext)?.companyId).toBe(2);
  expect(build({estimate:{...estimate,smetaType:'Внутренняя'},companyContext:withRole('главный_инженер')})).toBeNull();
});

test('XLSX preserves numeric amounts, quantities, correction and draft notice; PDF uses an eight-column landscape table',()=>{
  const html = build();
  const workbook = statementWorkbook(XLSX,html);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets['Документ'],{header:1});
  expect(rows.find(row=>row[2]==='Работа')).toEqual(['1','ГЭСН-01','Работа','м2',2,10.25,3.1,26.7]);
  expect(rows.find(row=>row[2]==='Импорт')[7]).toBe(100.01);
  expect(rows.find(row=>String(row[2]).includes('Поправка итога'))[7]).toBe(-0.01);
  const sumIndex = rows.findIndex(row=>row[0]==='Сумма рассчитанных строк');
  expect(rows[sumIndex][7]).toBe(126.7);
  expect(workbook.Sheets['Документ']['!merges']).toContainEqual({s:{r:sumIndex,c:0},e:{r:sumIndex,c:6}});
  expect(rows.flat().join(' ')).toContain('Метод расчёта не подтверждён');
  const pdf = statementPdf(html);
  expect(pdf.pageOrientation).toBe('landscape');
  const table = pdf.content.find(block=>block.table).table;
  expect(table.widths).toHaveLength(8);
  expect(table.body.every(row=>row.length===8)).toBe(true);
  expect(table.body.some(row=>row[7].text==='126,70 ₽')).toBe(true);
  expect(table.body.find(row=>row[0].text==='Сумма рассчитанных строк')[0].colSpan).toBe(7);
});

test('imported zero sentinels are incomplete while explicit zero provenance is retained',()=>{
  const base={isImported:true,itemType:'work',quantity:1,priceWork:0,priceMaterial:0,lineTotal:0,totalWork:0,totalMaterial:0};
  const source={...estimate,sections:[{name:'Работы',items:[
    {...base,name:'Пустая стоимость',lineTotalSource:''},
    {...base,name:'Явный ноль',lineTotalSource:'explicit_zero',priceWork:500},
  ]}]};
  const doc=parse(build({estimate:source}));
  const rows=Array.from(doc.querySelectorAll('tr'));
  expect(rows.find(row=>row.cells[2]?.textContent==='Пустая стоимость').cells[7].textContent).toBe('Не рассчитано');
  expect(rows.find(row=>row.cells[2]?.textContent==='Явный ноль').cells[7].textContent).toBe('0,00 ₽');
  expect(doc.body.textContent).toContain('Не рассчитано строк: 1');
});
